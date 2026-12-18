# 01 · 系统架构

## 1. 总体组成

```text
┌────────────────────────────────────────────────────────────────────┐
│ Electron 主进程 (main.js)                                          │
│  · BrowserWindow / 托盘 / 全局媒体键 / 主题                         │
│  · YouTube 登录窗口、iframe 导航与 Error 153 修复                   │
│  · 本地 HLS 回环中继 + SSRF 防护（server/core.js）                  │
│  · 字幕引擎 (subtitle.js)                                           │
│      ├─ 配置 sanitize / IPC 事件 / 日志 dataDir/subtitle.log       │
│      ├─ 16 kHz PCM 32ms 能量 VAD / 会话与历史上下文                 │
│      ├─ 双引擎调度：SenseVoice（实时） / Whisper（准确回退）        │
│      ├─ 流式翻译：OpenAI 兼容 /chat/completions (stream:true)        │
│      ├─ 翻译缓存：内存 LRU 512 → SQLite（node:sqlite）/ 可选 Redis   │
│      └─ 子进程管理：child_process.fork × 2（独立进程隔离 DLL）      │
└───────────┬──────────────────────────────────┬─────────────────────┘
            │ IPC (preload.js / window.TA)      │ fork + advanced IPC
            ▼                                   ▼
┌──────────────────────────────┐   ┌──────────────────────────────────┐
│ 渲染进程 renderer/           │   │ subtitle-sensevoice-worker.js    │
│  · 地球仪 + 频道列表 + 播放器 │   │  sherpa-onnx OfflineRecognizer   │
│  · getDisplayMedia 系统回环   │   │  SenseVoiceSmall int8 · CPU      │
│  · AudioContext 16k → Int16  │   │  部分/最终解码                   │
│  · 滚动字幕带 + 字幕设置弹窗  │   ├──────────────────────────────────┤
└──────────────────────────────┘   │ subtitle-whisper-worker.js       │
                                   │  @huggingface/transformers       │
                                   │  Whisper base ONNX q8 · 语言检测 │
                                   └──────────────────────────────────┘
```

Web 版（Docker：`node:20-slim`，端口 7094）仅复用 `server/core.js` 与渲染层的地球仪/频道/播放功能，不包含桌面端的 YouTube 登录窗口和实时字幕。

## 2. 实时字幕数据流（1.2.7）

1. **音频采集（渲染层）**
   - `getDisplayMedia({ video: true, audio: true })`，主进程 `setDisplayMediaRequestHandler` 在 Windows 上返回系统 `loopback` 音频源。
   - 丢弃视频轨，`AudioContext({ sampleRate: 16000 })` + `ScriptProcessor(4096)` 转 16 kHz 单声道 PCM（Int16），经 `TA.subtitleAudio(buffer)` 发到主进程。
2. **分帧与 VAD（主进程 `subtitle.js`）**
   - 32 ms 帧（512 samples），带 RMS 能量阈值和自适应噪声底；预卷帧保证句首辅音不丢。
   - 实时模式（SenseVoice）：`preRollFrames=4`、`minSpeechMs=180`、`silenceEndMs=280`（1.2.3 由 340 收紧）、`maxUtteranceMs=3400`（1.2.5 实测 2800ms 会截断长句丢上下文，保留 3400ms）；超长句切断时保留最后 ~160 ms（5 帧）重叠帧并继续下一句。
   - 准确模式（Whisper）：`preRollFrames=7`、`silenceEndMs=600`、`maxUtteranceMs=5200`，沿用 1.1.3 的整句切分。
3. **增量识别（SenseVoice 子进程）**
   - 一句开始后，累计语音 ≥ `minPartialMs=420ms` 且距上次请求 ≥ `partialIntervalMs=280ms`（1.2.3 由 360 收紧）时，把当前整句前缀（含预卷）发给子进程做 `partial` 解码。
   - 解码返回文本、语言标签（`<|zh|>`、`<|en|>` 等）与 SenseVoice 事件标签（`event`，如 `<|Speech|>` / `<|BGM|>`）；按顺序串行处理，同一句只保留一个在途请求，若前一请求占用则等下一帧再触发。
   - **纯音乐识别（1.2.1）**：`event === BGM` 且文本为空 / 噪声 / 极短碎片（如 `The.`、`我.`、`。`）时判定为纯音乐，不送入翻译；连续两次部分命中可提前显示“音乐”预览并停止该句后续部分解码，句末最终解码仍会兜底（若恢复出完整人声则按正常语音处理）。`event` 为 BGM 但带完整人声句子时仍正常识别翻译，避免把“带背景音乐的人声”误判为纯音乐。
   - Whisper 准确档：Whisper 转写后用 SenseVoice 子进程对同一段 PCM 做事件/短文本分类；纯音乐同样只输出“音乐”且不触发翻译。
   - **LocalAgreement**：把当前部分假设与上一次假设取最长公共前缀，英文按单词边界截断，得到只增不减的 `committedText`（稳定前缀）。两个相邻假设一致的部分才送入翻译，降低识别抖动。1.2.3 修复 SenseVoice 给每个 partial 自动补句末标点导致的假句号滞留：若新 agreement 恰为 `committedText` 去掉末尾句末标点的结果，则将 `committedText` 收缩到 agreement，允许前缀继续增长。
   - **句末提前收句（1.2.3；1.2.5 门槛调至 256ms）**：SenseVoice 部分结果到达时，若当前静音已达 `EARLY_FINALIZE_MIN_SILENCE_MS=256ms`（8 帧）且 `committedText` 或当前 partial 以句末标点 `.!?。！？…` 结束，则立即触发 `finishUtterance(state, false)` 做最终解码（日志 `sense early finalize`），不等满 `silenceEndMs=280ms` 或 3.4s 切句；1.2.3 的 224ms 门槛在 1.2.5 异步翻译负载下实测会误切日文短句，故调至 256ms；无静音门槛的版本实测会误切，故保留静音门槛。
   - 句末静音/超长触发 `partial:false` 最终解码；**发起最终解码前先调用 `startSpeculativeTranslation`**，用 `lastHypothesis || committedText` 并行发起投机翻译（1.2.5）；最终文本与 speculative 候选规范化一致时在 `finalizeUtteranceTextAsync` 中直接复用其译文（`translate final speculative reused`），否则取消并走常规最终翻译；最终文本覆盖显示。
   - 中文/粤语：部分文本若已是中文，直接作为译文预览/最终译文，不调用翻译接口。
4. **流式翻译（主进程 → OpenAI 兼容接口）**
   - 请求 `/chat/completions`：`stream:true`、`temperature:0`、`max_tokens:140`、`chat_template_kwargs:{enable_thinking:false}`，系统提示要求“只翻译当前内容、不脑补后半句、只输出简体中文”，并携带上一句原文/译文作为上下文。
   - SSE 逐行解析 `data:`，`choices[0].delta.content` 累加后清洗（去代码块/前缀/包裹引号），节流 ~60ms 发送增量译文事件；`lastEmittedTranslation` 避免流式回调与 Promise 完成时重复发送相同译文。
   - **短语包 / 术语表本地优先（1.2.6，1.2.7 扩充）**：在查 KV 缓存与调用模型之前，`translation-dictionary.js` 先做本地查找：`normalizeDictionarySource`（NFKC + 小写 + 去空白标点）后依次尝试 `lang|norm` 精确、全表唯一源、折叠重复假名/谚文后的精确匹配、≤24 字符短句近似（相似度 ≥0.94、候选上限 `FUZZY_MAX_CANDIDATES=600`）；命中即直接产出译文（日志 `translate partial|final dictionary hit layer=exact|fuzzy`），不发请求。术语表命中先用 `⟦G1⟧` 占位保护再交给模型，返回后 `restore` 还原。内置包随 asar 打包（`dictionary/phrases.jsonl`，1.2.7 共 825 条：ja 327 / ko 244 / en 254），用户包放 `<dataDir>/dictionary/*.jsonl`，用户包同 key 覆盖内置；设置项 `dictionaryEnabled` 可整体关闭。`subtitleCacheStats()` 返回 `dictionary.{phrases,glossary,fuzzyCandidates,hits,misses,lastError}`。
- **尽早草稿预览（1.2.5）**：`previewMode`（默认 `early` / 可选 `clause`）。`previewTranslationSourceFor(text, config)` 先调用 `previewTranslationSource` 取闭合分句（有闭合分句时始终优先且 `draft:false`）；`early` 模式下若没有闭合分句、且稳定前缀 `isUsefulEarlyDraftSource`（CJK/假名/谚文单位 ≥4），返回 `{source: 稳定前缀, draft: true}` 发一次草稿预览译文；英文等拉丁文本不做早期草稿。每个 utterance **最多一个早期草稿**（`partialDraft` 标记），避免长句期间反复重译闪烁；闭合分句仍可正常升级覆盖。部分翻译事件 payload 增加 `provisional`，日志 `translate partial ok mode=draft|clause`；草稿译文同样写入持久化缓存。`clause` 模式保持 1.2.4 的完整分句行为。
   - **完整分句部分翻译（1.2.3）**：`previewTranslationSource` 先调用 `extractCompleteClauseSource` 从稳定前缀提取已经闭合的分句（分隔符 `, ， 、 ; ； : ： . ! ? 。 ！ ？ …`；英文标点要求后接空白/引号/结尾，CJK/全角直接成立，忽略数字小数点）作为部分翻译原文。**位于整段 `committedText` 末尾的句末标点不作为分句边界**（SenseVoice 会给每个 partial 自动补句号，避免翻译未说完的半句）；内部已闭合分句（如 `Hello everyone,`）正常送译；没有标点的长句仅在 ≥12 英文/数字词或 ≥24 CJK 单位时兜底整段预览翻译；其余情况等待句末最终翻译。
   - **部分翻译门控（1.2.2）**：英文首次至少 2 词（或 ≥8 字符），非 ASCII 文本中 CJK/假名/谚文至少 4 个单位；后续稳定前缀仅在新增 ≥2 个英文/数字词或 ≥3 个 CJK 单位时才重译（标点/空白/单个词增量跳过）；未达门槛时保留上次已翻译前缀，等待累计增长。中文/粤语直通路径不受门控影响。
   - **流式卡顿替换（1.2.2）**：旧部分请求在途且已有可见译文（`partialTranslation` 非空）、新稳定前缀达到门槛且旧请求已启动 ≥120ms 时，立即 `abort` 旧请求并发起最新前缀请求；旧回调通过 `AbortSignal` + controller 身份校验，避免晚到译文回写覆盖新译文。同一前缀失败后会记录 `partialFailedSource`，前缀增长前不重复刷失败请求。
   - **持久化翻译结果缓存（1.2.4；取代 1.2.3 纯内存 512 条 LRU）**：独立模块 `translation-cache-store.js` 提供三层存储，`createTranslationCacheManager` 统一调度：
     - **内存 LRU 512 条**（前端热缓存，命中返回 `layer=memory`）。
     - **SQLite 持久化 KV（默认）**：Electron 45 内置 Node 24 的 `node:sqlite`（零原生依赖、无需 rebuild），文件 `<dataDir>/translation-cache.sqlite`；`PRAGMA journal_mode=WAL`、`synchronous=NORMAL`、`busy_timeout=3000`；表 `translation_cache(key PK, source_norm, source_text, translation, model, base_url, target_lang, prompt_version, created_at, last_hit_at, hit_count)` + `last_hit_at` 索引。默认上限 TTL 30 天、最多 50,000 条、文件+WAL+SHM 共 50MB；写入时 `ON CONFLICT(key) DO UPDATE`，每 64 次写入执行 maintenance（删除过期、按 `last_hit_at` 保留最近条目、超体积时按最旧 10% 批次裁剪并 `wal_checkpoint(TRUNCATE)`）；打开时也会维护一次。只保存成功非空译文；读取时校验 `source_norm` 防止归一化碰撞错误命中；损坏库（头部不是 SQLite）及 `-wal`/`-shm` 改名为 `.corrupt-<时间戳>` 保留，不自动删除并重建空库；`node:sqlite` 不可用（或 dataDir 不可写）时自动回退纯内存并在 stats 中报告 `effective=memory`。
     - **可选 Redis 后端**：`cacheBackend=redis` + `redisUrl`（仅允许 `redis:` / `rediss:`，存入 `state.json`、不写日志）；懒加载 `ioredis@6.2.0`，`lazyConnect`、连接超时 800ms、单次命令超时 180ms；key=`tvatlas:tr:v1:` + sha256(缓存 key)，值直接存译文字符串并带 `EX` TTL（默认 30 天）；查询先 memory 再 Redis 再本地 SQLite；写入同时写 Redis 与本地 SQLite 作为断线兜底；Redis 失败后 30 秒内跳过 Redis，直接使用内存+SQLite；`clear()` 用 SCAN+DEL 删除本前缀 keys。
     - **缓存 key 与失效**：`v2|zh-Hans|p1|baseUrl(去尾斜杠)|model|normalizeComparableSource(text)`（`TRANSLATION_TARGET_LANG='zh-Hans'`、`TRANSLATION_PROMPT_VERSION=1`；改提示词/目标语言时递增版本）；接口地址、模型、目标语言、提示词版本任一变化自然隔离；忽略大小写/空白/标点，不含 API Key 与上一句上下文以最大化重复命中率。
     - **异步查询与生命周期**：`maybeStartPartialTranslation` 与 `finalizeUtteranceTextAsync` 异步查缓存，并带 `finalRequested` / `partialCacheSeq` / 会话 epoch 等校验，丢弃或切换会话后旧查询不会回写；最终翻译用 `finalTranslationStarted` 防重复启动；`resetSession` 不清缓存；`stop()` 关闭 SQLite/Redis 连接；`clearTranslationCache()` 清空三层并重置统计，SQLite 执行 `VACUUM` + `wal_checkpoint(TRUNCATE)` 收缩文件。缓存命中分别记录 `translate partial cache hit ... layer=...` / `translate final cache hit ... layer=...`。
     - 隐私边界：SQLite 文件含识别原文与译文；设置里提供“清空翻译缓存”与“仅内存（不落盘）”切换。`node:sqlite` 在开发用 Node 22/24 会输出 ExperimentalWarning，属正常现象；缓存仅在 Electron 主进程访问，无跨进程写竞争。
   - **关于真正的 LLM KV cache**：由 LM Studio/llama.cpp 服务端管理，OpenAI 兼容接口不能直接控制；系统提示词与上下文格式保持固定前缀便于服务端自行复用；应用层结果缓存（内存+SQLite/Redis）等价实现“同样内容不二次请求翻译”，两者互补。
   - **句末最终翻译（1.2.2/1.2.3/1.2.5）**：最终解码时先检查中文直通与最终缓存；缓存未命中后检查并行 speculative 候选——`normalizeComparableSource(speculative.source) === normalizeComparableSource(finalText)` 时等待其完成并经 `canReuseSpeculativeTranslation` 校验后复用，写最终缓存与 `previousPair`（日志 `translate final speculative reused`）；不匹配/失败则 `cleanupSpeculativeTranslation` abort 并继续；然后用 `canReusePartialTranslation` 比较规范化文本（忽略大小写/空白/标点）；若已完成的稳定前缀（`partialDone=true`）与最终文本一致则直接复用译文并更新 `previousPair`，否则取消未完成的部分翻译并发起最终翻译。说明：真正的 LLM KV cache 由 LM Studio/llama.cpp 服务端管理，OpenAI 兼容接口不能直接控制；系统提示词保持稳定前缀便于服务端复用，应用层结果缓存等价实现相同内容不二次请求。
   - 兼容不回 SSE 的 OpenAI 兼容实现（若响应 `application/json` 则直接取 `message.content`）。
   - **噪声行清理（1.2.2）**：SenseVoice/Whisper 最终判为噪声、语音过短、请求失败或队列溢出的句子由 `discardUtterance` 中止翻译并发送 `subtitle-result {id, discard:true, final:false}`，渲染层按 id 移除临时字幕行，避免残留 `翻译中…`。
5. **渲染层滚动字幕带**
   - 最多保留最近 3 条字幕；普通小窗显示最近 2 条，展开小窗显示最近 3 条。
   - 每条由原文（小字）和译文（大字）组成；最新一条高亮，旧条半透明；译文流式原位更新；中文直通时原文与译文相同时只显示大字一份，避免重复。
   - 状态 chip 显示“实时字幕 · 模型名 / 翻译中… / 翻译失败原因 / 引擎加载中”。

## 3. IPC 与配置

### 渲染层 → 主进程（preload 暴露）

| API | IPC | 说明 |
| --- | --- | --- |
| `subtitleState()` | `subtitle:state` | 获取引擎状态 |
| `subtitleGetConfig()` / `subtitleSetConfig(config)` | `subtitle:get-config` / `subtitle:set-config` | 读取/保存字幕配置；保存后 `sanitize`、保存状态并 `resetSession` |
| `subtitleTest(config)` | `subtitle:test` | 测试翻译接口连通性（非流式） |
| `subtitleCacheStats()` | `subtitle:cache-stats` | 读取缓存后端、有效后端、条目/文件大小、Redis 状态、命中/未命中统计（1.2.4） |
| `subtitleClearCache()` | `subtitle:cache-clear` | 清空内存、SQLite、Redis 本前缀缓存并重置统计（1.2.4） |
| `subtitleStartCapture()` / `subtitleStopCapture()` | `subtitle:start` / `subtitle:stop` | 开始/结束字幕会话 |
| `subtitleAudio(buffer)` | `subtitle:audio` | 发送 Int16 PCM |

### 主进程 → 渲染层

| 事件 | 载荷 | 说明 |
| --- | --- | --- |
| `subtitle-status` | `{available, loading, ready, error, active, engine, model, worker, language, engines}` | 任一引擎加载/失败/启动/停止时广播 |
| `subtitle-original` | `{id, original, stableOriginal, language, final, music?, ts}` | 部分或最终原文（带行 id）；纯音乐预览带 `music: true` |
| `subtitle-translation` | `{id, translation, translated, done, error, music?, provisional?, ts}` | 流式增量译文；1.2.5 起部分/草稿译文带 `provisional` |
| `subtitle-result` | `{id, original, translation, translated, error, language, final, music?, ts}` 或 `{id, discard:true, final:false, ts}` | 一句最终结果；纯音乐结果 `music: true`、原文/译文均为“音乐”；`discard:true` 表示丢弃噪声/失败行，渲染层移除对应字幕行 |

### 配置项（`DEFAULT_SUBTITLE_CONFIG`）

`{ baseUrl: 'http://127.0.0.1:1234/v1', apiKey: '', model: 'qwen3-4b-instruct-2507', sourceLanguage: 'auto', showOriginal: true, engine: 'auto', previewMode: 'early', dictionaryEnabled: true, cacheBackend: 'sqlite', redisUrl: '' }`

- `engine`: `auto` | `realtime` | `accurate`，1.2.0 新增。
- `sourceLanguage`: 支持 `auto` 与 20+ 语言代码（1.2.0 增加 `yue` 粤语）。
- `previewMode`: `early`（默认，尽早草稿预览：闭合分句优先，无标点 CJK 稳定前缀 ≥4 字发一次草稿）| `clause`（仅完整分句，1.2.4 行为），1.2.5 新增；旧配置缺省补 `early`，非法值回退 `early`。
- `cacheBackend`: `sqlite`（默认，本地持久化）| `memory`（仅内存不落盘）| `redis`（共享 Redis，失败回退内存+SQLite），1.2.4 新增。
- `redisUrl`: 可空；非空时必须为 `redis:` 或 `rediss:` 地址，仅 Redis 模式使用，不写日志，1.2.4 新增。
- `dictionaryEnabled`: 默认 `true`；关闭后不查短语包/术语表，直接走 KV 缓存与 LLM，1.2.6 新增；旧配置缺省补 `true`。
- `sanitizeSubtitleConfig` 校验协议（http/https）、长度、语言代码、引擎枚举、预览模式枚举、缓存后端枚举、Redis URL 协议与 `dictionaryEnabled` 布尔值，防止非法配置；旧 `state.json` 缺省字段自动补齐为 `previewMode: 'early'`、`dictionaryEnabled: true`、`cacheBackend: 'sqlite'` / 空字符串。

## 4. 为什么两个 ASR 引擎用独立子进程

1.2.0 最初尝试在同一个 Electron 主进程里用两个 `worker_threads` 分别加载 SenseVoice 与 Whisper，测试发现：

- `sherpa-onnx-win-x64` 自带 `onnxruntime.dll`（约 17.8 MB）；
- `onnxruntime-node` 也自带 `onnxruntime.dll`（约 14.7 MB），版本不同；
- Windows 的 DLL 加载是进程级共享的，worker 线程不隔离原生库；后加载的一方报 `The operating system cannot run %1`。

改为 `child_process.fork`（`serialization: 'advanced'`，支持 Int16Array 结构化传输）分别启动两个子进程后，两个引擎可同时就绪、互不影响；任一引擎崩溃也不会拖垮主进程。子进程通过环境变量 `TV_ATLAS_WORKER_DATA` 接收模型路径，退出/异常时主进程按最多 3 次、间隔 1.5 秒自动重启。

## 5. 打包与运行时路径

- 开发：`appDir` 下直接读取 `sensevoice/models/sense-voice`、`whisper/models` 和 worker 脚本。
- 打包（electron-builder，asar 开启）：
  - `subtitle-sensevoice-worker.js`、`subtitle-whisper-worker.js`、`node_modules/**` 解包到 `resources/app.asar.unpacked/`；
  - `sensevoice/models/sense-voice/**`、`whisper/models/**` 放入 `resources/` 作为 `extraResources`；
  - 主进程在 packaged 模式下用 `app.asar.unpacked` 下的 worker 路径 fork 子进程，子进程自然从其同级 `node_modules` 解析原生依赖。
- 日志：`%APPDATA%\TV Atlas\subtitle.log`（追加写，超过 1 MB 清空重写），记录引擎加载耗时、每句音频长度、部分/最终解码耗时、翻译耗时与首 token 延迟；1.2.3 新增 `sense early finalize chars=... silence=...ms total=...ms`、`translate partial cache hit ...`、`translate final cache hit ...` 等日志；1.2.4 缓存命中日志带 `layer=memory|sqlite|redis`，SQLite 初始化/降级/损坏恢复也会写日志（不含 Redis URL）。
- 缓存文件：`%APPDATA%\TV Atlas\translation-cache.sqlite` 及 `-wal`/`-shm`，损坏恢复时旁侧保留 `.corrupt-<时间戳>` 备份；仅 Windows 字幕启用时使用。