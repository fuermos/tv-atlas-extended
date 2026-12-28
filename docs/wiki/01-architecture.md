# 01 · 系统架构

## 1. 总体组成

```text
┌────────────────────────────────────────────────────────────────────┐
│ Electron 主进程 (main.js)                                          │
│  · BrowserWindow / 托盘 / 全局媒体键 / 主题                         │
│  · YouTube 登录窗口、iframe 导航与 Error 153 修复                   │
│  · 本地 HLS 回环中继 + SSRF 防护（server/core.js）                  │
│  · GitHub Release 更新器（updater.js）：检查/下载/SHA-256 校验/升级  │
│      + 平台替换策略：Windows 便携 exe / Linux AppImage / macOS zip  │
│  · 字幕引擎 (subtitle.js)                                           │
│      ├─ 配置 sanitize / IPC 事件 / 日志 dataDir/subtitle.log       │
│      ├─ 16 kHz PCM 32ms 能量 VAD / 会话与历史上下文                 │
│      ├─ 双引擎调度：SenseVoice（实时） / Whisper（准确回退）        │
│      ├─ 断句完整度 + Smart Turn v3.2 ONNX 语义端点（1.2.8）         │
│      ├─ 流式翻译：OpenAI 兼容 /chat/completions (stream:true)        │
│      ├─ 翻译缓存：内存 LRU 512 → SQLite（node:sqlite）/ 可选 Redis   │
│      │   （v3 key、草稿/碎片不落盘、v2 读透迁移、同 key 单飞）       │
│      └─ 子进程管理：child_process.fork × 2（独立进程隔离 DLL）       │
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

## 2. 实时字幕数据流（1.2.8）

1. **音频采集（渲染层）**
   - `getDisplayMedia({ video: true, audio: true })`，主进程 `setDisplayMediaRequestHandler` 在 Windows 上返回系统 `loopback` 音频源。
   - 丢弃视频轨，`AudioContext({ sampleRate: 16000 })` + `ScriptProcessor(4096)` 转 16 kHz 单声道 PCM（Int16），经 `TA.subtitleAudio(buffer)` 发到主进程。
2. **分帧与 VAD（主进程 `subtitle.js`）**
   - 32 ms 帧（512 samples），带 RMS 能量阈值和自适应噪声底；预卷帧保证句首辅音不丢。
   - 实时模式（SenseVoice，1.2.8 参数）：`preRollFrames=4`、`minSpeechMs=180`、`partialIntervalMs=280`、基础 `silenceEndMs=280`、`maxUtteranceMs=3400`（软上限）、`maxUtteranceExtendMs=5200`、`ambiguousSilenceEndMs=600`、`incompleteSilenceEndMs=900`；超长句切断时保留最后 ~160 ms（5 帧）重叠帧并继续下一句。
   - 准确模式（Whisper）：`preRollFrames=7`、`silenceEndMs=600`、`maxUtteranceMs=5200`，沿用整句切分；无部分文本可评估，停顿后直接以 `reason=silence` 收句（不进入 Smart Turn/完整度决策）。
3. **增量识别（SenseVoice 子进程）**
   - 一句开始后，累计语音 ≥ `minPartialMs=420ms` 且距上次请求 ≥ `partialIntervalMs=280ms`（1.2.3 由 360 收紧）时，把当前整句前缀（含预卷）发给子进程做 `partial` 解码。
   - 解码返回文本、语言标签（`<|zh|>`、`<|en|>` 等）与 SenseVoice 事件标签（`event`，如 `<|Speech|>` / `<|BGM|>`）；按顺序串行处理，同一句只保留一个在途请求，若前一请求占用则等下一帧再触发。
   - **纯音乐识别（1.2.1）**：`event === BGM` 且文本为空 / 噪声 / 极短碎片（如 `The.`、`我.`、`。`）时判定为纯音乐，不送入翻译；连续两次部分命中可提前显示“音乐”预览并停止该句后续部分解码，句末最终解码仍会兜底（若恢复出完整人声则按正常语音处理）。`event` 为 BGM 但带完整人声句子时仍正常识别翻译，避免把“带背景音乐的人声”误判为纯音乐。
   - Whisper 准确档：Whisper 转写后用 SenseVoice 子进程对同一段 PCM 做事件/短文本分类；纯音乐同样只输出“音乐”且不触发翻译。
   - **LocalAgreement**：把当前部分假设与上一次假设取最长公共前缀，英文按单词边界截断，得到只增不减的 `committedText`（稳定前缀）。两个相邻假设一致的部分才送入翻译，降低识别抖动。1.2.3 修复 SenseVoice 给每个 partial 自动补句末标点导致的假句号滞留：若新 agreement 恰为 `committedText` 去掉末尾句末标点的结果，则将 `committedText` 收缩到 agreement，允许前缀继续增长。
   - **句末提前收句（1.2.3；1.2.5 门槛调至 256ms；1.2.8 仅强完整句触发）**：SenseVoice 部分结果到达时，`shouldEarlyFinalizePartial` 取最长/最新 hypothesis，仅当当前静音已达 `EARLY_FINALIZE_MIN_SILENCE_MS=256ms`（8 帧）、文本评估为 `complete && strongEnding`（句末标点或明确的日/韩终结形式，且非续接助词/连接词/英文虚词结尾）时立即触发 `finishUtterance(state, false)`（日志 `sense early finalize` / `reason=early_punct`），不再仅凭一个自动补出的句号误切未说完的半句。
   - **停顿端点评估与续接（1.2.8）**：静音到达基础 280ms 时，先对当前文本做 `evaluateSentenceCompleteness`：
     - 强完整句（`complete && strongEnding`）立即收句（`reason=silence_complete`）。
     - 其余情况进入 pending（记录 `startPauseEndpointCheck` 预算），调用 Smart Turn 语义端点检测（预算 220ms；加载中/超时/不可用则回退文本规则）并配合 `evaluatePendingEndpoint` + 220ms `setTimeout` 唤醒（修复音频帧一次性推送/停止时 pending 永不收句的问题）：`incomplete` 最长续等 900ms（`incompleteSilenceEndMs`）；`ambiguous` 最长续等 600ms（`ambiguousSilenceEndMs`）或 Smart Turn `prob>=0.5`；`complete` 但弱结尾仅在 `prob<0.35` 时延长；续接型 incomplete 且总长≥3400ms 可延至 `maxUtteranceExtendMs=5200`，其他在 3400ms 收句（日志 `sense extend reason=maxlen_incomplete` / `utterance ... reason=maxlen|maxlen_extended`）。
     - 语音恢复时清除 pending 计时器与标记，允许跨短停顿/气口合并；`finishUtterance` 重置 pending，日志带 `reason=`（`early_punct` / `silence_complete` / `silence_turn` / `silence_turn_confident` / `silence_incomplete_extended` / `silence_ambiguous` / `silence_incomplete` / `maxlen` / `maxlen_extended` 等）。stop/endCapture/噪声丢弃同时清理 pending timer。
   - 句末静音/超长触发 `partial:false` 最终解码；**发起最终解码前先调用 `startSpeculativeTranslation`**，用 `lastHypothesis || committedText` 并行发起投机翻译（1.2.5）；1.2.8 调整顺序为先启动 speculative 再 `abortPartialTranslation`，使 speculative 可 join 正在进行的 partial 单飞请求并在 partial 取消后继续完成；最终文本与 speculative 候选规范化一致时在 `finalizeUtteranceTextAsync` 中直接复用其译文（`translate final speculative reused`），否则取消并走常规最终翻译；最终文本覆盖显示。
   - 中文/粤语：部分文本若已是中文，直接作为译文预览/最终译文，不调用翻译接口。
4. **流式翻译（主进程 → OpenAI 兼容接口）**
   - 请求 `/chat/completions`（1.2.10 起）：`stream:true`；**Hy-MT3 官方推荐单轮指令**（只看原文，无 system prompt、不附带上一句上下文；含术语表占位符时追加“原样保留 ⟦Gn⟧ 占位符，不翻译/删除”说明）；采样参数 `temperature:0.7`、`top_p:0.6`、`top_k:20`、`repetition_penalty:1.05`；`max_tokens = max(128, min(512, ceil(len*2 + (stream ? 48 : 64))))`；`chat_template_kwargs:{enable_thinking:false}`。1.2.9 及以前为 system+user 双消息、`temperature:0`、`max_tokens:140` 并附带上一句中英对照；1.2.10 A/B 显示旧上下文方案延迟更高且无质量增益，改为官方单轮（详见 `02-technology-options.md` 6.6）。
   - SSE 逐行解析 `data:`，`choices[0].delta.content` 累加后清洗（去代码块/前缀/包裹引号），节流 ~60ms 发送增量译文事件；`lastEmittedTranslation` 避免流式回调与 Promise 完成时重复发送相同译文。
   - **短语包 / 术语表本地优先（1.2.6，1.2.7 扩充）**：在查 KV 缓存与调用模型之前，`translation-dictionary.js` 先做本地查找：`normalizeDictionarySource`（NFKC + 小写 + 去空白标点）后依次尝试 `lang|norm` 精确、全表唯一源、折叠重复假名/谚文后的精确匹配、≤24 字符短句近似（相似度 ≥0.94、候选上限 `FUZZY_MAX_CANDIDATES=600`）；命中即直接产出译文（日志 `translate partial|final dictionary hit layer=exact|fuzzy`），不发请求。术语表命中先用 `⟦G1⟧` 占位保护再交给模型，返回后 `restore` 还原。内置包随 asar 打包（`dictionary/phrases.jsonl`，1.2.7 共 825 条：ja 327 / ko 244 / en 254），用户包放 `<dataDir>/dictionary/*.jsonl`，用户包同 key 覆盖内置；设置项 `dictionaryEnabled` 可整体关闭。`subtitleCacheStats()` 返回 `dictionary.{phrases,glossary,fuzzyCandidates,hits,misses,lastError}`。
- **尽早草稿预览（1.2.5）**：`previewMode`（默认 `early` / 可选 `clause`）。`previewTranslationSourceFor(text, config)` 先调用 `previewTranslationSource` 取闭合分句（有闭合分句时始终优先且 `draft:false`）；`early` 模式下若没有闭合分句、且稳定前缀 `isUsefulEarlyDraftSource`（CJK/假名/谚文单位 ≥4），返回 `{source: 稳定前缀, draft: true}` 发一次草稿预览译文；英文等拉丁文本不做早期草稿。每个 utterance **最多一个早期草稿**（`partialDraft` 标记），避免长句期间反复重译闪烁；闭合分句仍可正常升级覆盖。部分翻译事件 payload 增加 `provisional`，日志 `translate partial ok mode=draft|clause`；草稿译文同样写入持久化缓存。`clause` 模式保持 1.2.4 的完整分句行为。
   - **完整分句部分翻译（1.2.3）**：`previewTranslationSource` 先调用 `extractCompleteClauseSource` 从稳定前缀提取已经闭合的分句（分隔符 `, ， 、 ; ； : ： . ! ? 。 ！ ？ …`；英文标点要求后接空白/引号/结尾，CJK/全角直接成立，忽略数字小数点）作为部分翻译原文。**位于整段 `committedText` 末尾的句末标点不作为分句边界**（SenseVoice 会给每个 partial 自动补句号，避免翻译未说完的半句）；内部已闭合分句（如 `Hello everyone,`）正常送译；没有标点的长句仅在 ≥12 英文/数字词或 ≥24 CJK 单位时兜底整段预览翻译；其余情况等待句末最终翻译。
   - **部分翻译门控（1.2.2）**：英文首次至少 2 词（或 ≥8 字符），非 ASCII 文本中 CJK/假名/谚文至少 4 个单位；后续稳定前缀仅在新增 ≥2 个英文/数字词或 ≥3 个 CJK 单位时才重译（标点/空白/单个词增量跳过）；未达门槛时保留上次已翻译前缀，等待累计增长。中文/粤语直通路径不受门控影响。
   - **流式卡顿替换（1.2.2）**：旧部分请求在途且已有可见译文（`partialTranslation` 非空）、新稳定前缀达到门槛且旧请求已启动 ≥120ms 时，立即 `abort` 旧请求并发起最新前缀请求；旧回调通过 `AbortSignal` + controller 身份校验，避免晚到译文回写覆盖新译文。同一前缀失败后会记录 `partialFailedSource`，前缀增长前不重复刷失败请求。
   - **持久化翻译结果缓存（1.2.4；1.2.8 缓存治理与 v3 key）**：独立模块 `translation-cache-store.js` 提供三层存储，`createTranslationCacheManager` 统一调度：
     - **内存 LRU 512 条**（前端热缓存，命中返回 `layer=memory`）。
     - **SQLite 持久化 KV（默认）**：Electron 45 内置 Node 24 的 `node:sqlite`（零原生依赖、无需 rebuild），文件 `<dataDir>/translation-cache.sqlite`；`PRAGMA journal_mode=WAL`、`synchronous=NORMAL`、`busy_timeout=3000`；表 `translation_cache(key PK, source_norm, source_text, translation, model, base_url, target_lang, prompt_version, created_at, last_hit_at, hit_count)` + `last_hit_at` 索引。默认上限 TTL 30 天、最多 50,000 条、文件+WAL+SHM 共 50MB；写入时 `ON CONFLICT(key) DO UPDATE`，每 64 次写入执行 maintenance（删除过期、按 `last_hit_at` 保留最近条目、超体积时按最旧 10% 批次裁剪并 `wal_checkpoint(TRUNCATE)`）；打开时也会维护一次。只保存成功非空译文；读取时校验 `source_norm` 防止归一化碰撞错误命中；损坏库（头部不是 SQLite）及 `-wal`/`-shm` 改名为 `.corrupt-<时间戳>` 保留，不自动删除并重建空库；`node:sqlite` 不可用（或 dataDir 不可写）时自动回退纯内存并在 stats 中报告 `effective=memory`。1.2.8 `stats()` 新增 `cumulativeHits`（`SUM(hit_count)`）与 `hitRows`（`hit_count>0` 的行数），`getCacheStats` async await 后返回，修复 UI 永远显示 0。
     - **可选 Redis 后端**：`cacheBackend=redis` + `redisUrl`（仅允许 `redis:` / `rediss:`，存入 `state.json`、不写日志）；懒加载 `ioredis@6.2.0`，`lazyConnect`、连接超时 800ms、单次命令超时 180ms；key=`tvatlas:tr:v1:` + sha256(缓存 key)，值直接存译文字符串并带 `EX` TTL（默认 30 天）；查询先 memory 再 Redis 再本地 SQLite；写入同时写 Redis 与本地 SQLite 作为断线兜底；Redis 失败后 30 秒内跳过 Redis，直接使用内存+SQLite；`clear()` 用 SCAN+DEL 删除本前缀 keys。
     - **缓存 key 与失效（1.2.8 升 v3，1.2.10 p1→p2）**：`v3|zh-Hans|p2|baseUrl(去尾斜杠)|model|g<glossaryHash>|<normalizeComparableSource(text)>`（`TRANSLATION_TARGET_LANG='zh-Hans'`、`TRANSLATION_PROMPT_VERSION=2`；改提示词/目标语言时递增版本）；`normalizeComparableSource` 使用 `NFKC` 归一化；`glossaryHash` 取自 `translation-dictionary.getGlossaryHash()`（SHA-256 前 12 位，无术语表为 `none`）；接口地址、模型、目标语言、提示词版本、术语表内容任一变化自然隔离；忽略大小写/空白/标点，不含 API Key 与上一句上下文以最大化重复命中率。1.2.10 因 prompt/采样参数变更升为 p2，旧 p1 行不命中但保留不删，按 TTL/LRU 淘汰。
     - **治理规则（1.2.8）**：草稿 partial（`isDraft`）只以 `{memoryOnly:true}` 读写内存 LRU，不落 SQLite/Redis；`isPersistableCacheSource` 要求归一化长度 ≥4（`MIN_PERSIST_CACHE_CHARS=4`），避免“去죠。”类 3 字碎片和一次性半句污染 SQLite；speculative/partial 被 final 复用时由 final 写入最终 key 持久化；`createTranslationSingleflight` 合并相同 key 的并发翻译请求（流式回调共享，每个调用方仍收到增量）；1.2.8 调整 speculative 与 abort partial 顺序使 speculative 可 join 在途 partial 请求。
     - **旧缓存读透迁移（1.2.8）**：v3 未命中且当前无术语表（`glossaryHash==='none'`）时，按 1.2.4–1.2.7 的 v2 key（旧归一化不含 NFKC）再查 SQLite/Redis，命中即复用旧译文并异步写入 v3（日志 `translate cache migrated v2->v3 layer=...`）；配置了术语表时不复用 v2，避免绕过术语保护。旧行保留不删除，按 TTL/LRU 自然淘汰。
     - **异步查询与生命周期**：`maybeStartPartialTranslation` 与 `finalizeUtteranceTextAsync` 异步查缓存，并带 `finalRequested` / `partialCacheSeq` / 会话 epoch 等校验，丢弃或切换会话后旧查询不会回写；最终翻译用 `finalTranslationStarted` 防重复启动；`resetSession` 不清缓存；`stop()` 关闭 SQLite/Redis 连接；`clearTranslationCache()` 清空三层并重置统计，SQLite 执行 `VACUUM` + `wal_checkpoint(TRUNCATE)` 收缩文件。缓存命中分别记录 `translate partial cache hit ... layer=...` / `translate final cache hit ... layer=...`。
     - 隐私边界：SQLite 文件含识别原文与译文；设置里提供“清空翻译缓存”与“仅内存（不落盘）”切换。`node:sqlite` 在开发用 Node 22/24 会输出 ExperimentalWarning，属正常现象；缓存仅在 Electron 主进程访问，无跨进程写竞争。
   - **关于真正的 LLM KV cache**：由 LM Studio/llama.cpp 服务端管理，OpenAI 兼容接口不能直接控制；1.2.10 官方单轮 prompt 更短、服务端 prefix 更简单，应用层结果缓存（内存+SQLite/Redis）继续消除相同内容二次翻译，两者互补。
   - **句末最终翻译（1.2.2/1.2.3/1.2.5）**：最终解码时先检查中文直通与最终缓存；缓存未命中后检查并行 speculative 候选——`normalizeComparableSource(speculative.source) === normalizeComparableSource(finalText)` 时等待其完成并经 `canReuseSpeculativeTranslation` 校验后复用，写最终缓存（1.2.10 起不再写/使用 `previousPair` 上下文）（日志 `translate final speculative reused`）；不匹配/失败则 `cleanupSpeculativeTranslation` abort 并继续；然后用 `canReusePartialTranslation` 比较规范化文本（忽略大小写/空白/标点）；若已完成的稳定前缀（`partialDone=true`）与最终文本一致则直接复用译文，否则取消未完成的部分翻译并发起最终翻译。
   - 兼容不回 SSE 的 OpenAI 兼容实现（若响应 `application/json` 则直接取 `message.content`）。
   - **噪声行清理（1.2.2）**：SenseVoice/Whisper 最终判为噪声、语音过短、请求失败或队列溢出的句子由 `discardUtterance` 中止翻译并发送 `subtitle-result {id, discard:true, final:false}`，渲染层按 id 移除临时字幕行，避免残留 `翻译中…`。
5. **渲染层滚动字幕带**
   - 最多保留最近 3 条字幕；普通小窗显示最近 2 条，展开小窗显示最近 3 条。
   - 每条由原文（小字）和译文（大字）组成；最新一条高亮，旧条半透明；译文流式原位更新；中文直通时原文与译文相同时只显示大字一份，避免重复。
   - 状态 chip 显示“实时字幕 · 模型名 / 翻译中… / 翻译失败原因 / 引擎加载中”。
   - **会话指标与字幕历史（1.2.10）**：`renderer/app.js` 记录 `subtitleLatency`（首字幕/首译文相对开始采集的毫秒）与 `subtitleHistory`（每句 `startedAt`/`endedAt` 相对毫秒、原文、译文、语言、状态；停止后保留，新会话清空，最多 2000 条）；设置页状态行显示延迟与句数；导出时 `subtitleHistory` 经 `subtitle:export-history` IPC 交给主进程，主进程 `dialog.showSaveDialog` 选择目标路径后调用 `subtitle-export.js` 的 `formatSubtitleHistory` 写 TXT/CSV/SRT。
   - **独立悬浮字幕窗（1.2.10）**：主进程创建透明、无边框、`alwaysOnTop`、`skipTaskbar`、`showInactive` 的 `BrowserWindow`（`renderer/overlay.html` + `overlay.js`），默认关闭；渲染层用 30ms 节流把最近 2 条字幕与显示配置发给主进程 `subtitle:overlay-sync`，主进程 `webContents.send('overlay:update', payload)` 转发；悬浮窗整卡 `-webkit-app-region: drag` 可拖动，位置尺寸节流回存 `state.settings.overlayBounds`；关闭只隐藏，主窗口退出时销毁。

## 3. IPC 与配置

### 渲染层 → 主进程（preload 暴露）

| API | IPC | 说明 |
| --- | --- | --- |
| `subtitleState()` | `subtitle:state` | 获取引擎状态 |
| `subtitleGetConfig()` / `subtitleSetConfig(config)` | `subtitle:get-config` / `subtitle:set-config` | 读取/保存字幕配置；保存后 `sanitize`、保存状态并 `resetSession` |
| `subtitleTest(config)` | `subtitle:test` | 测试翻译接口连通性（非流式） |
| `subtitleCacheStats()` | `subtitle:cache-stats` | 读取缓存后端、有效后端、条目/文件大小、Redis 状态、`cumulativeHits`/`hitRows` 命中统计、短语包/术语表与 Smart Turn 状态（1.2.4；1.2.8 改 async 并修复） |
| `subtitleClearCache()` | `subtitle:cache-clear` | 清空内存、SQLite、Redis 本前缀缓存并重置统计（1.2.4） |
| `subtitleStartCapture()` / `subtitleStopCapture()` | `subtitle:start` / `subtitle:stop` | 开始/结束字幕会话 |
| `subtitleAudio(buffer)` | `subtitle:audio` | 发送 Int16 PCM |
| `subtitleExportHistory(payload)` | `subtitle:export-history` | 弹出保存对话框导出当前会话字幕记录（payload `{format, lines}`，format CSV/SRT/TXT；1.2.10） |
| `subtitleOverlaySync(payload)` / `subtitleOverlayGetState()` | `subtitle:overlay-sync` / `subtitle:overlay-state` | 同步渲染层字幕与悬浮窗配置、读取悬浮窗状态（1.2.10） |
| `updateGetState()` / `updateCheck()` | `update:get-state` / `update:check` | 读取更新状态；请求 GitHub latest Release 并选择当前平台资产（1.2.11） |
| `updateDownloadAndInstall()` | `update:install` | 流式下载资产、校验大小/SHA-256、调度当前平台安装/替换并退出重启（1.2.11） |
| `updateOpenRelease()` / `updateShowDownloaded()` | `update:open-release` / `update:show-downloaded` | 打开发布页；在文件管理器中定位已下载且校验通过的更新包（1.2.11） |

### 主进程 → 渲染层

| 事件 | 载荷 | 说明 |
| --- | --- | --- |
| `subtitle-status` | `{available, loading, ready, error, active, engine, model, worker, language, engines, smartTurn}` | 任一引擎加载/失败/启动/停止时广播；1.2.8 起含 `smartTurn` 状态 |
| `subtitle-original` | `{id, original, stableOriginal, language, final, music?, ts}` | 部分或最终原文（带行 id、时间戳）；纯音乐预览带 `music: true`；1.2.10 起渲染层据此记录首字幕耗时与历史原文 |
| `subtitle-translation` | `{id, translation, translated, done, error, music?, provisional?, ts}` | 流式增量译文；1.2.5 起部分/草稿译文带 `provisional` |
| `subtitle-result` | `{id, original, translation, translated, error, language, final, music?, ts}` 或 `{id, discard:true, final:false, ts}` | 一句最终结果；纯音乐结果 `music: true`、原文/译文均为“音乐”；`discard:true` 表示丢弃噪声/失败行，渲染层移除对应字幕行 |
| `update-status` | 状态快照 `{phase, currentVersion, latestVersion, updateAvailable, releaseUrl, targetLabel, assetName, assetSize, notes, received, total, percent, filePath, message, error}` | 更新状态机变更（含下载进度）；1.2.11 |
| `update-open` | `{check?: boolean}` | 托盘/macOS 菜单触发打开更新弹窗；1.2.11 |

### 配置项（`DEFAULT_SUBTITLE_CONFIG`）

`{ baseUrl: 'http://192.168.0.3:1234/v1', apiKey: '', model: 'hy-mt3-1.8b', defaultsVersion: 2, sourceLanguage: 'auto', showOriginal: true, engine: 'auto', previewMode: 'early', dictionaryEnabled: true, cacheBackend: 'sqlite', redisUrl: '', overlayEnabled: false, overlayFontSize: 24, overlayOpacity: 0.85 }`

- `baseUrl`: 1.2.10 起默认 `http://192.168.0.3:1234/v1`（共享局域网 LM Studio，使用方无需显卡/本地模型）；旧配置若仍为 `127.0.0.1` / `localhost` / `[::1]` 且端口路径为 `:1234/v1` 的旧默认值，`sanitizeSubtitleConfig` 会迁移到新默认；其他自定义主机/端口保留。
- `model`: 1.2.10 起默认 `hy-mt3-1.8b`（1.2.9 默认 `hy-mt2-1.8b`；1.2.0–1.2.8 默认 `qwen3-4b-instruct-2507`）；旧配置缺省或空字符串时自动补默认模型。1.2.12 起 `loadState()` 会先调用 `migrateLegacySubtitleDefaults`，对没有 `defaultsVersion: 2` 的旧配置一次性将历史默认模型（`hy-mt2-1.8b` / `qwen3-4b-instruct-2507`）迁移到当前默认 `hy-mt3-1.8b`；其他自定义模型保留，迁移后用户在设置里手动改回 `hy-mt2-1.8b` 保存会保留（版本已为 2，不再重复迁移）。
- `defaultsVersion`: 1.2.12 新增，`DEFAULT_SUBTITLE_CONFIG` 为 `2`（`SUBTITLE_CONFIG_VERSION`）；表示配置已按第 2 版默认值完成迁移。旧配置缺省或 `< 2` 时执行一次性历史默认模型迁移并写入 `2`，`sanitizeSubtitleConfig` 输出保留该字段；后续若默认模型再次变化，可升版本号并在迁移函数中追加规则。
- `overlayEnabled` / `overlayFontSize`（14–40） / `overlayOpacity`（0.3–1，界面 30–100%）: 1.2.10 新增悬浮字幕窗配置，默认关闭、24px、85%；窗口位置尺寸存 `state.settings.overlayBounds`。

- `engine`: `auto` | `realtime` | `accurate`，1.2.0 新增。
- `sourceLanguage`: 支持 `auto` 与 20+ 语言代码（1.2.0 增加 `yue` 粤语）。
- `previewMode`: `early`（默认，尽早草稿预览：闭合分句优先，无标点 CJK 稳定前缀 ≥4 字发一次草稿）| `clause`（仅完整分句，1.2.4 行为），1.2.5 新增；旧配置缺省补 `early`，非法值回退 `early`。
- `cacheBackend`: `sqlite`（默认，本地持久化）| `memory`（仅内存不落盘）| `redis`（共享 Redis，失败回退内存+SQLite），1.2.4 新增。
- `redisUrl`: 可空；非空时必须为 `redis:` 或 `rediss:` 地址，仅 Redis 模式使用，不写日志，1.2.4 新增。
- `dictionaryEnabled`: 默认 `true`；关闭后不查短语包/术语表，直接走 KV 缓存与 LLM，1.2.6 新增；旧配置缺省补 `true`。
- `sanitizeSubtitleConfig` 校验协议（http/https）、长度、语言代码、引擎枚举、预览模式枚举、缓存后端枚举、Redis URL 协议与 `dictionaryEnabled` 布尔值、悬浮窗字号/透明度范围，并迁移旧回路 LM Studio 默认地址，防止非法配置；旧 `state.json` 缺省字段自动补齐为默认模型 `hy-mt3-1.8b`（1.2.10+）、默认地址 `http://192.168.0.3:1234/v1`、`previewMode: 'early'`、`dictionaryEnabled: true`、`cacheBackend: 'sqlite'` / 空字符串、`overlayEnabled:false` / `overlayFontSize:24` / `overlayOpacity:0.85`。1.2.12 起 `main.js` 的 `loadState()` 先调用 `migrateLegacySubtitleDefaults(parsed.settings.subtitles)` 再 sanitize（输出保留 `defaultsVersion`）。

## 4. 为什么两个 ASR 引擎用独立子进程

1.2.0 最初尝试在同一个 Electron 主进程里用两个 `worker_threads` 分别加载 SenseVoice 与 Whisper，测试发现：

- `sherpa-onnx-win-x64` 自带 `onnxruntime.dll`（约 17.8 MB）；
- `onnxruntime-node` 也自带 `onnxruntime.dll`（约 14.7 MB），版本不同；
- Windows 的 DLL 加载是进程级共享的，worker 线程不隔离原生库；后加载的一方报 `The operating system cannot run %1`。

改为 `child_process.fork`（`serialization: 'advanced'`，支持 Int16Array 结构化传输）分别启动两个子进程后，两个引擎可同时就绪、互不影响；任一引擎崩溃也不会拖垮主进程。子进程通过环境变量 `TV_ATLAS_WORKER_DATA` 接收模型路径，退出/异常时主进程按最多 3 次、间隔 1.5 秒自动重启。

**1.2.8 Smart Turn 与原生库加载顺序**：Smart Turn 使用 `onnxruntime-node@1.20.1`，在 Electron 主进程懒加载（不启动第三个子进程）；主进程不 `require('sherpa-onnx-node')`（SenseVoice 子进程才加载），所以不会与 sherpa 的 `onnxruntime.dll` 冲突。实测在同一 Node/Electron 主进程里若先 `require('sherpa-onnx-node')` 再加载 `onnxruntime-node`，会报 `onnxruntime_binding.node ... The operating system cannot run %1`；反过来先 onnxruntime 后 sherpa 正常。因此 e2e/探针脚本如需在父进程用 sherpa 读 wav，必须在文件顶部先 `require('onnxruntime-node')`；真实应用无此问题。Smart Turn 加载失败或推理异常只记录状态并回退文本+VAD 规则，不影响字幕。

## 5. 打包与运行时路径

- 开发：`appDir` 下直接读取 `sensevoice/models/sense-voice`、`whisper/models`、`smart-turn/models` 和 worker 脚本。
- 打包（electron-builder，asar 开启）：
  - `subtitle-sensevoice-worker.js`、`subtitle-whisper-worker.js`、`node_modules/**` 解包到 `resources/app.asar.unpacked/`；
  - `sensevoice/models/sense-voice/**`、`whisper/models/**`、`smart-turn/models/**` 放入 `resources/` 作为 `extraResources`（`resources/sensevoice/models/sense-voice`、`resources/whisper/models`、`resources/smart-turn/models`）；
  - `build.files` 包含 `smart-turn.js`（1.2.8 新增）；`onnxruntime-node` 的 darwin/linux 二进制通过 files 排除规则不进入 Windows 包，仅保留 `win32/x64`；
  - 主进程在 packaged 模式下用 `app.asar.unpacked` 下的 worker 路径 fork 子进程，子进程自然从其同级 `node_modules` 解析原生依赖；Smart Turn 以 `resourcesPath/smart-turn/models/...` 加载模型。
- 日志：`%APPDATA%\TV Atlas\subtitle.log`（追加写，超过 1 MB 清空重写），记录引擎加载耗时、每句音频长度、部分/最终解码耗时、翻译耗时与首 token 延迟；1.2.3 新增 `sense early finalize chars=... silence=...ms total=...ms`、`translate partial cache hit ...`、`translate final cache hit ...` 等日志；1.2.4 缓存命中日志带 `layer=memory|sqlite|redis`，SQLite 初始化/降级/损坏恢复也会写日志（不含 Redis URL）；1.2.8 新增 `smart-turn ready model=... loadMs=...`、`sense endpoint ...`、`utterance ... reason=...`、`translate cache migrated v2->v3 ...` 等日志。
- 缓存文件：`%APPDATA%\TV Atlas\translation-cache.sqlite` 及 `-wal`/`-shm`，损坏恢复时旁侧保留 `.corrupt-<时间戳>` 备份；仅 Windows 字幕启用时使用。
- 更新目录：`<userData>/updates/` 保存下载的安装包与 `upgrade.log`；Windows 便携版退出后由 detached PowerShell helper 启动新版；Linux AppImage 由 detached bash helper 等旧进程退出后把旧文件改名为 `.bak-<version>-<timestamp>`、替换并 `nohup` 启动；macOS 解压 zip 到临时目录、旧 `.app` 改名为 `.bak-...` 后替换并 `open -n`，无写入权限或处于 AppTranslocation 时回退为手动安装并打开下载目录。

## 6. GitHub Release 更新器与多平台打包（1.2.11）

- **核心模块 `updater.js`**（纯 Node，无 Electron 依赖，可单测）：
  - 版本比较：`parseVersion` / `compareVersions` / `isNewerVersion`（支持 `v1.2.11`、`1.2.11`、预发布后缀）。
  - 平台资产映射 `platformAssetTarget(platform, arch)`：`win32/x64 → TV-Atlas-<ver>-win-x64.exe`（portable）、`linux/x64 → TV-Atlas-<ver>-linux-x64.AppImage`、`darwin/x64|arm64 → TV-Atlas-<ver>-mac-x64|arm64.zip`；其他平台返回 null（UI 可打开发布页手动下载）。
  - 检查更新 `fetchLatestRelease()`：优先 `GET https://api.github.com/repos/fuermos/tv-atlas-extended/releases/latest`（12s 超时，含 `tag_name/body/published_at/assets[]`），失败回退 `https://github.com/fuermos/tv-atlas-extended/releases.atom` 解析最新 tag 并按命名规则构造资产 URL（无 SHA-256 digest 时仍按 HTTPS+大小校验下载，可用 GitHub API 时强制校验 digest）。
  - 资产选择：`selectAsset` 精确匹配 `expectedAssetName`，若无则按平台后缀正则兜底；缺目标资产返回 `assetError` 而不误选错误平台包。
  - 安全边界：`validateAssetUrl` 仅允许 `https://github.com/fuermos/tv-atlas-extended/releases/download/` 且拒绝 userinfo；`safeAssetFilename` 限制 basename、禁止路径分隔符与 `..`；下载流写 `.part`，校验字节数与 `sha256:<hex>`（若 API 提供 digest），成功后原子重命名，失败清理 `.part`；已有同名且 SHA-256 一致的文件直接复用。
- **主进程状态机（`main.js`）**：`phase ∈ idle | checking | available | up-to-date | downloading | installing | restarting | manual | error`；状态保存在 `updateState` 并广播 `update-status`；并发检查合并为一个 `updateCheckPromise`，下载/安装期间拒绝重复触发；启动后 4 秒静默检查一次（不打断界面），顶部下载图标显示红点（`has-update`）、托盘菜单与 macOS 应用菜单增加 `Check for Updates…`。
- **UI（`renderer/`）**：顶部下载按钮打开更新弹窗，显示当前版本/平台、状态文字、进度条（API 无总大小时为不确定动画）、Release notes（仅 available/downloading/installing/restarting 时显示）、按钮组：检查更新、下载并一键升级、打开下载目录、打开发布页、关闭；支持 Esc/点击遮罩关闭；web 模式隐藏更新入口。
- **一键升级策略**：
  - Windows portable：下载新版 exe（浏览器/应用不覆盖当前运行文件），退出后由 detached PowerShell helper 等待当前 PID 结束再 `Start-Process` 启动新版，日志写 `updates/upgrade.log`。
  - Linux AppImage：通过 `process.env.APPIMAGE` 识别当前包路径；helper 等进程退出后备份旧文件为 `.bak-<version>-<timestamp>`，复制新版并 `chmod +x` 替换后 `nohup` 启动，失败时自动恢复备份；若未通过 AppImage 运行则直接 `chmod +x` 启动下载的新版。
  - macOS：从 `app.getPath('exe')` 向上定位 `.app`；仅在父目录可写且非 `/Volumes`/AppTranslocation 时自动安装：`ditto -x -k` 解压 zip、找到 `.app`、旧包改名 `.bak-...`、替换并 `open -n`，失败恢复备份；否则进入 `manual` 状态并 `shell.showItemInFolder` 定位下载包。
  - 安装失败/校验失败进入 `error` 状态，保留日志和已下载文件，不自动删除用户数据。
- **多平台构建与 CI**：
  - `package.json` 的 `build` 已含 Windows portable x64、Linux AppImage x64、macOS zip x64/arm64 三个 target，artifactName 统一为 `TV-Atlas-<version>-<platformKey>.<ext>`，与 updater 命名规则一一对应；`build.files` 包含 `updater.js`。
  - 新增 `.github/workflows/build-release.yml`（`workflow_dispatch`）：Windows/Linux/macOS 三 job 并行，`npm ci`（跳过 onnxruntime CUDA 下载）→ `npm run model:fetch` → `npm test` → electron-builder 构建并上传 artifact；可选输入 `release_tag` 时通过 `gh release upload --clobber` 上传到已有 Release。
  - 本地无 Docker 时使用远端服务器 `node:20-slim` 容器交叉构建 Linux/macOS（设置 `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` 与镜像变量）；容器 Node 20 不含 `node:sqlite`，不在此容器跑 SQLite 单测（本地 Node 22 通过全部单测，当前 74 条）。

## 7. 默认翻译配置版本迁移（1.2.12）

- `subtitle.js` 定义 `SUBTITLE_CONFIG_VERSION = 2`、`LEGACY_DEFAULT_MODELS = new Set(['hy-mt2-1.8b', 'qwen3-4b-instruct-2507'])` 与 `migrateLegacySubtitleDefaults(input)`：
  - 读取 `defaultsVersion`（非数字按 `0`）；若 `< 2` 且当前 `model`（trim + 小写）在 `LEGACY_DEFAULT_MODELS` 中，则替换为 `DEFAULT_SUBTITLE_CONFIG.model`（`hy-mt3-1.8b`）；
  - 其他模型名（用户自定义或已手动选择）原样保留；
  - 始终写入 `defaultsVersion = SUBTITLE_CONFIG_VERSION`（2）。
- `DEFAULT_SUBTITLE_CONFIG` 增加 `defaultsVersion: SUBTITLE_CONFIG_VERSION`；`sanitizeSubtitleConfig` 输出并保留 `defaultsVersion`（合法正整数取整，缺失/非法回退当前版本）。
- `main.js` 的 `loadState()` 在读取旧 `state.json` 后、`sanitizeSubtitleConfig` 之前调用迁移函数，因此旧版保存的 `hy-mt2-1.8b` / `qwen3-4b-instruct-2507` 与旧 loopback LM Studio 地址会在同一次加载中分别完成模型与地址迁移；保存/首次持久化后 `state.json` 带 `defaultsVersion: 2`。
- 语义边界：迁移仅在旧配置（无 `defaultsVersion` 或 `< 2`）执行一次；用户在 1.2.12+ 设置界面手动选择 `hy-mt2-1.8b` 并保存后，因 `defaultsVersion` 已是 2，后续启动不会再被改回 `hy-mt3-1.8b`。缓存 key 包含模型名，模型迁移后旧模型缓存不会被新模型复用（旧缓存按 TTL/LRU 自然淘汰，不主动删除）。
## 8. 1.3.0：双源（TV / Radio）、字幕翻译双开关与外观主题系统

### 8.1 TV / Radio 双内容源
- **核心层 `server/core.js`**：
  - 常量：`RADIO_UA`、`MAX_RADIO_BYTES=16MB`、`RADIO_CACHE_MINUTES=1440`、`DEFAULT_RADIO_MIRRORS`（`https://de1.api.radio-browser.info`、`at1`、`nl1`、`fi1`、`all`），支持 `options.radioMirrors` 与 `RADIO_BROWSER_MIRRORS` 覆盖。
  - `radioFetch` 按镜像顺序请求（12s 超时、校验 JSON 数组），记住成功镜像；`cachedRadioFetch` 读写 `CACHE_DIR/radio/world.json` 与 `CACHE_DIR/radio/countries/XX.json`（24h 新鲜缓存，失败回退旧缓存）。
  - 动作：`radio-world`（`has_geo_info=true&hidebroken=true&order=clickcount&limit=500`）、`radio-more`（世界缓存随机 120）、`radio-country`（`countrycode=XX`，过滤 `countryCode===upper`）、`radio-search`（先按国家名转国家查询；否则并发 name/tag 合并去重最多 240，10 分钟内存缓存，双失败回退世界缓存）、`radio-random`（`order=random&limit=160` 排除 exclusions，失败回退世界缓存）。
  - `normalizeRadioRows` 将 Radio Browser 行规范为统一 station 结构（`uuid=stationuuid`、`url=url_resolved`、`favicon`、`countryCode`、`tags` 最多 12 个、`codec`、`bitrate`、`latitude/longitude` 过滤越界与 0,0、`kind:'radio'`），过滤非法 uuid 与非 http(s) URL 并去重。
  - 流中继 `handleStream`：识别 M3U/M3U8/PLS/SCPLS 扩展名或 Content-Type；HLS 播放列表继续 `rewritePlaylist`；普通 M3U/PLS 由 `extractFirstPlaylistUrl`（M3U 首个非注释 URL、PLS `FileN=`、相对 URL 解析）提取首个流后 302 到 `/stream?url=...`；保留公共地址校验与大小上限。
- **状态与持久化**：`state.json` 新增 `contentMode`（`tv`/`radio`）、`radioFavorites`、`radioRecent`、`lastRadioStation`；`sanitizeStation` 统一写入 `kind`；`cachePath` 为 `radio-world`/`radio-country-XX` 提供独立缓存；`state:set` 校验保存；`external:open` 允许无 userinfo 的 http/https URL。渲染层用 `S.libraries.{tv,radio}` 暂存各自 world/favorites/recent/lastStation，切换前 `captureLibrary`，切换后 `loadLibraryData`。
- **前端模式切换与竞态保护**：顶部 `#sourceSwitch` 的 `data-source="tv|radio"` 按钮；`switchContentMode` 停止播放、清空浏览视图、递增 `fetchSequence` 并清空 `activeFetch/pendingFetch`；`callFetchAction` 把 `world/world-more/search/country/random` 映射到 `radio-*`；`loadInitialWorld`、`runWorldExpansion`、`refreshCountryInBackground`、`fetchCountryFlow` 返回后校验模式与 `randomEpoch`，防止 TV 首屏回包污染 Radio 世界（首轮探针发现的真实竞态）。
- **收音机播放舞台**：`#radioStage` 展示台标（`radioArtImg` 加载失败回退 FM 占位与颜色字母）、LIVE RADIO 标签、台名、`M.stationDetails`（国家/编码/码率/标签）、动态光晕 `radioGlowColor(uuid)` 与 5 条均衡器条；`startPlayback` 对收音机走本地 `/stream` 代理；`updateSubtitleUI` 在字幕 overlay 显示时隐藏 `radioStageTip` 避免文字重叠；台标 `img` 加 `referrerpolicy="no-referrer"`。
- **字幕复用**：Windows 系统回环采集当前系统输出声音，收音机在 `<video>` 中播放的音频与电视一样进入同一实时字幕/翻译管线；Linux/macOS 仍仅提示字幕仅 Windows 可用。

### 8.2 字幕 / 翻译独立开关
- `subtitle.js`：`DEFAULT_SUBTITLE_CONFIG.translateEnabled = true`；`sanitizeSubtitleConfig` 保留/校验 `translateEnabled`（旧配置缺省为 true）；导出 `isTranslationEnabled(config)`。
- 引擎门控：`startSpeculativeTranslation`、`maybeStartPartialTranslation`、`finalizeUtteranceTextAsync` 在关闭翻译时直接跳过短语包/缓存/LLM 翻译，并在最终结果中以 `translation:''`、`translated:false` 回传识别原文；若关闭时存在在途翻译，`abortPendingTranslations()` 中止请求与投机翻译，AbortError 路径检测到关闭态时回退原文结果；`getStatus()` 返回 `translationEnabled`。
- IPC：`preload.js` 暴露 `subtitleSetTranslationEnabled(enabled)` → `main.js` `subtitle:set-translation-enabled` 更新并持久化 `state.settings.subtitles.translateEnabled`，关闭时调用 `abortPendingTranslations()`，返回 `{ok, config, status}`。
- 渲染层：PiP 标题栏新增 `#pipTranslateBtn`（`翻译 开`/`翻译`），与 `#pipCcBtn`（`字幕 开`/`字幕`）独立；`renderSubtitleLines` 在关闭翻译时只渲染一行主字幕（识别原文或“音乐”，保留“正在聆听…”占位；不渲染“翻译中…/翻译失败”）；`onSubtitleOriginal` 仅在翻译开启时置 `pending`，`onSubtitleTranslation` 在关闭时忽略；`applyMusicLine` 仅在开启翻译时写 `translation`；`onSubtitleResult` 在关闭时强制 `line.translation=''`；`currentOverlayPayload` 将原文放入 `translation` 字段使悬浮窗去重为主字幕；chip 在关闭时显示“· 原文”。

### 8.3 主题预设与自定义配色
- 持久化：`state.appearance = { preset, accent, background }`（`preset` 合法值：`''` 跟随系统/旧主进程明暗、`midnight`、`ocean`、`aurora`、`forest`、`ember`、`dawn`；颜色为 `#rrggbb`，空串表示跟随主题）；`main.js` `sanitizeAppearance` 在 `defaultState`/`loadState`/`state:set` 中校验；`web-bridge.js` 同样把 `appearance` 纳入 state 读写。
- 主题引擎（`renderer/app.js`）：`THEME_PRESETS` 定义 6 套主题的 accent/background/dark；`applyAppearance` 根据预设或自定义背景亮度切换 `body.light/body.dark` 与 `body.dataset.theme`，清除再写入 `THEME_VARS` 内联 CSS 变量（背景、前景、面板/控件 alpha、`--accent`、地图 `--map-bg/sphere/land/grid/outline/signal/tooltip`），自定义背景用颜色混合派生地球仪与面板色；随后调用 `applyPalette()` 同步 Canvas 地球仪，并更新 `syncAppearanceControls` 中预设选中态与颜色输入值；`persistAppearanceSoon` 150ms 防抖写入 `state:set({appearance})`。
- 样式：`renderer/styles.css` 的 `body.dark[data-theme=...]` 与 `body.light[data-theme="dawn"]` 定义 6 套预设变量；自定义色以内联变量覆盖。新增 `#themeModal` 弹窗（预设网格 + 强调色/背景色 color input + 跟随主题重置按钮 + 恢复默认/完成），顶部调色板图标按钮 `#themeBtn`（`icons.js` 新增 `palette`）。
- 与旧主题系统兼容：主进程托盘/菜单的 `theme-changed` 事件仍调用 `setTheme(dark)`，存入 `S.systemDark`；仅当 `appearance.preset===''` 且无自定义背景时决定午夜/晨光；显式主题或自定义背景优先。

## 9. 1.3.1：收音机前字幕带与翻译缓存先读/热预载

### 9.1 收音机 PiP 底部字幕 dock
- `renderer/app.js` 的 `updateSubtitleUI()`：当字幕视图激活且当前平台支持字幕时给 `#pipStage` 加 `captions-active`，否则移除；删除 `line.pending` 时 chip 显示“翻译中…”的分支（翻译中只由字幕行内文案表示，chip 只保留 error）。
- `renderer/styles.css`：`body.radio-mode .pip-stage.captions-active .radio-stage` 底部预留字幕带空间（普通 124px、expanded 170px）；`body.radio-mode .subtitle-overlay` 贴底全宽、自下而上深色渐变、只显示 active 行、原文/译文各 2 行截断、普通 chip 隐藏；电视模式不套用该覆盖。
- 结果：收音机台名/台标/均衡器保持在上方舞台区，字幕与错误提示在底部独立字幕带，不遮挡电台信息。

### 9.2 翻译缓存读取顺序与预热
- 字幕/翻译管线：ASR（SenseVoice/Whisper）每次音频实时识别，无识别结果缓存；翻译开启时每个候选句按 **短语包/术语表（精确/唯一源/重复音折叠/短句近似）→ 内存 LRU（512）→ Redis（如选）→ SQLite → 流式 LLM** 顺序。
- 草稿/`memoryOnly` 仅读内存，不读 SQLite/不落盘；最终句若归一化长度 ≥4 且非音乐/非空才写入持久缓存；key 为 `v3|zh-Hans|p2|baseUrl|model|g术语表hash|NFKC归一化原文`（含模型/接口/术语表隔离；无术语表可读透 v2 旧行迁移）。
- 1.3.1 修复：`startSpeculativeTranslation()` 现先 `await lookupTranslationCache(specCacheKey, candidate, config)`，命中直接复用（日志 `translate speculative cache hit`），未命中才 `runSharedTranslation()`；避免重复句在最终 ASR 解码前仍发一次投机请求。
- 1.3.1 新增启动热预载：`translation-cache-store.js` SQLite store 增 `recent(limit)`，manager 增 `warm(cfg, limit)` 把最近 `last_hit_at` 的至多 512 条灌入内存 LRU（不增加命中/写入统计）；`subtitle.js` `start()` 调 `warmTranslationCache()`，日志 `translation cache preloaded entries=N memory=M layer=sqlite`。此前启动预加载的是 ASR/Smart Turn 模型、短语包与电台目录缓存；翻译 SQLite 是惰性打开、内存缓存启动为空，但首次 lookup 仍会查 SQLite。
- 边界：实时电台多为一次性新句，缓存命中天然有限（长句尤甚）；重复播放/回放/常见短句受益；投机候选与最终 ASR 词形不一致时仍可能多一次投机请求（最终仍走缓存精确命中）。


## 10. 1.5.0 台标代理缓存与平台裁剪（2026-12-25）

### 10.1 台标/电台图标代理
- **新增模块**：`artwork-proxy.js`（主进程与 Web 共享），由 `server/core.js` 创建实例并暴露 `core.handleArtwork(req,res,url)`；桌面主进程本地回环 HTTP 服务新增 `/artwork?url=...`，`main.js` 通过 `--tv-artwork-base=` 传给 preload，渲染层用 `TA.artworkUrl(url)` 生成代理地址，`renderer/app.js` 的 `artworkSrc()` 同时用于收音机舞台台标与播放面板台标。
- **校验链**：`validateArtworkUrlSyntax()` 仅允许 `http/https`，拒绝内嵌账号密码、空白/控制字符/反斜杠、authority 中的 `%`、单段主机名与非法域名标签；`resolveTarget()` 对每一跳解析 DNS，所有地址必须是公网 IP（桌面 `allowDnsFakeIp` 兼容 198.18/15 fake-IP），并把地址列表交给 `http.request` 的 `lookup` 固定连接；手动处理 301/302/303/307/308，最多 3 跳；整体 8 秒 deadline；响应体 ≤1 MiB；`inspectArtwork()` 校验 PNG（拒 APNG/非法 IHDR/IEND）、JPEG（8-bit SOF0–2、≤64 scans、EOI 结尾）、GIF（宽高 ≤1024）、WebP（VP8/VP8L/VP8X，拒 ANIM）；SVG/HTML/未知格式一律拒绝。
- **缓存与响应**：缓存键为规范化 URL 的 SHA-256，文件位于 `Core CACHE_DIR/artwork/<hash>.img`，TTL 7 天；命中直接返回，过期重新抓取失败时回退旧缓存。响应带 `Content-Type`（校验后的 MIME）、`Cache-Control: public, max-age=86400`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'; sandbox` 与 CORS 头；错误仅返回 400/403/502 通用文本。
- **CSP**：`renderer/index.html` 的 `img-src` 从 `'self' data: https: http:` 收紧为 `'self' data: http://127.0.0.1:*`，外链图标无法绕过代理；媒体流 `media-src` 保持原样（电视直链播放需要）。

### 10.2 平台条件打包
- `package.json` 的 `build.extraResources` 移到 `build.win.extraResources`：仅 Windows 包携带 `sensevoice/models/sense-voice`、`whisper/models`、`smart-turn/models`；Linux/macOS 包只含 `app.asar` 与 `app.asar.unpacked`。`package.json` 的 `files` 增加 `artwork-proxy.js`。
- `.github/workflows/build-release.yml` 中 Linux/macOS 任务不再执行 `npm run model:fetch`；Windows 保持。`server/core.js` 的 `VERSION` 改为读取 `package.json`，避免再次落后于应用版本。

### 10.3 上游兼容改动落点
- Radio Atlas #95 的缩放清晰度：本项目已有详细/简略地图 LOD（`detailScaleEnter=1.8`、`detailScaleExit=1.6`、`worldCountries`、`ringIsCulled` 视锥裁剪），本次在 `paintCountries()` 按 `globeScale - detailScaleEnter` 动态增强详细地图国界线宽（0.7→1.25px）、描边透明度（0.34→0.55）与高亮国界线宽（1.5→2.0px），不增加几何计算。
- Radio Atlas #92/#70/#83/#90：`renderer/app.js` 增加 `describeMediaError()` 映射媒体错误码并在收音机舞台提示/画中画显示失败原因与重试提示；`server/core.js` `normalizeRadioRows()` 在 `url_resolved` 为空时回退 `url`（非 http 已解析地址仍丢弃），`radioFetch()` 每个镜像重试 3 次（150/300ms 退避）；CSS 增加 `:focus-visible`、`prefers-reduced-motion`，HTML 为状态提示添加 `role=status/aria-live=polite`。


## 11. 1.6.0 跨平台外置 ASR 采集与 CI（2026-12-25）

### 11.1 平台能力判定与采集开关
- `subtitle.js` 导出 `isLocalAsrSupported(platform)`（仅 `win32`）与 `getSubtitleCaptureAvailability(config, platform)`：Windows 始终可用且走内置双引擎；Linux/macOS 返回 `externalOnly=true`、`captureExperimental=true`，只有 `crossPlatformCapture===true` 且 `externalAsrUrl` 非空才 `available=true`，否则返回对应的中文引导错误。`resolveEngineName()` 在非 Windows 恒返回 `external`；`start()` 仍仅在 win32 启动本地 worker。
- `DEFAULT_SUBTITLE_CONFIG` 增加 `crossPlatformCapture: false`，`sanitizeSubtitleConfig` 保留并清洗该字段；`state.json` 旧配置缺省即关闭，不改变 Windows 行为。
- `main.js`：Linux 添加 `app.commandLine.appendSwitch('enable-features','PulseaudioLoopbackForScreenShare')`，macOS 添加 `ScreenCaptureKitAudio,ScreenCaptureKitStreamPickerSonoma`；`configureDisplayMedia()` 条件从 `win32` 改为 `win32 || crossPlatformCapture===true`；`app.whenReady()` 全平台调用 `subtitleEngine.start()`（非 Windows 仅预热翻译缓存，不加载模型）；`APPEARANCE_PRESETS` 添加 `contrast`。
- `preload.js` 的 `subtitleAvailable` 改为 `true`（各平台均露出设置入口，实际状态由主进程 `getStatus` 控制）；renderer 根据 `TA.platform !== 'win32'` 显示实验区、强制外置模式、禁用「自动/实时低延迟/高准确」选项，并在保存后由 `subtitle-status` 刷新为就绪文案。

### 11.2 CI 与可访问性
- 新增 `.github/workflows/ci.yml`：`push` main 与 `pull_request` 触发，matrix `ubuntu-latest/windows-latest/macos-latest` + Node 22，`npm ci`（`ONNXRUNTIME_NODE_INSTALL_CUDA=skip`）→ `npm run lint:syntax` → `npm test`；不替换原有手动发布 workflow。
- `package.json` 新增 `lint:syntax`（`node --check` 覆盖 main/preload/subtitle/artwork-proxy/updater/renderer app/globe/server core）；`tests/subtitle-platform.test.js` 4 条覆盖平台判定与配置清洗。
- 主题 `contrast` 使用 `body.dark[data-theme="contrast"]` 纯黑背景、白色前景、`#ffe14d` 强调与 3px 黄色 `:focus-visible` 描边；帮助页键盘表新增 Tab/Shift+Tab 与 Enter/Space 两行。Linux 包仍不携带字幕模型，读取/状态逻辑只在非 Windows 启用外置路径。

## 12. 1.7.0 多语言翻译、Edge TTS、自定义 M3U/EPG 与渲染器模块化（2026-12-25）

- **渲染器拆分**：`renderer/app.js` 保留主控逻辑，拆出 `tv-utils.js`（主题预设/颜色/`artworkSrc`/`escapeHtml`/字幕徽标等 `window.TVUtils`）、`tts-player.js`（`window.TVTtsPlayer`）、`library-tools.js`（`window.TVLibraryTools`：M3U/XMLTV/列表窗口）；`index.html` 按 `web-bridge → model → icons → globe → hls → tv-utils → library-tools → tts-player → app` 顺序加载。
- **多语言翻译**：`subtitle.js` 定义 `TARGET_LANGUAGES`（10 种，默认 `zh-Hans`）与各语言独立 prompt/terms；`targetLanguageOf`/`translationPromptFor`/`translationCacheKey`（v3）/`translationLegacyCacheKey`（v2）均按目标语言区分；短语包/术语表仅 `zh-Hans` 启用；`isTargetPassThrough` 对简体中文保留中文/粤语直通、繁体永不直通、其他语言按 base 匹配直通。配置新增 `targetLanguage/ttsEnabled/ttsProvider/ttsVoice/ttsRate/ttsVolume`。
- **翻译重试**：`TRANSLATION_RETRYABLE_STATUS={429,503}`、`TRANSLATION_MAX_RETRIES=2`、`retryAfterMsFromHeader`（秒/HTTP 日期，上限 8s）；普通与流式请求按 Retry-After 或指数退避重试，支持 AbortSignal，流式重试清空已累积内容。
- **Edge TTS**：`tts-engine.js` 实现 Edge WebSocket 协议与 Sec-MS-GEC v2 token（CS64 + 定制 SHA-256），`TtsService` 合并同 key inflight 并接缓存；`tts-cache-store.js` 为磁盘 MP3 + JSON 索引 LRU（默认 100 MB / 30 天）；主进程新增 `tts:*` IPC；`tts-player.js` 仅播报最终译文、跳过音乐/标点、连续去重、队列 3 条丢弃最旧、入队即预取、切台/停止/配置变化停播、失败 4s 冷却。
- **导出校对**：`subtitle-export.js` 新增 WebVTT；`main.js` 导出对话框支持 vtt；字幕设置新增历史编辑器（最近 200 条编辑/删除，导出仍全量）。
- **自定义 M3U / EPG / 拨测**：`stream-probe.js` 提供 SSRF 防护的 `probeStreamUrl` 与 `fetchPublicText`；主进程新增 `radio:probe`/`epg:fetch` 与 `customStations`/`epgUrl` 持久化，`sanitizeStation` 保留 `tvgId/groupTitle/custom`；cache 支持 `epg.json`（60 分钟过期）；`app.js` 接入标题栏「源」面板、M3U 导入/清除、EPG 加载/自动刷新/当前与下一节目行、流拨测与结果展示。
- **列表与测试**：`renderList` 改用 `TVLibraryTools.computeWindow`、rAF 节流与窗口 key 复用；`tests/v170-features.test.js` 13 条覆盖上述核心逻辑；`package.json` 升至 1.7.0 并把新模块加入 `build.files` 与 `lint:syntax`。

## 13. 1.7.1 播报门控、重复词抑制、原声归零与系统本地 TTS（2026-12-25）

- **播报小开关与门控**：`renderer/index.html` 的 `.pip-actions` 新增 `pipTtsBtn`（与字幕/翻译同款 `.pip-text-btn` 小开关）；`app.js` 新增 `subtitleTtsGateOpen()`（需 `subtitleActive && subtitleTranslationEnabled && canUseSubtitles()`）、`setSubtitleTtsEnabled`/`toggleSubtitleTts`/`forceDisableSubtitleTts`；`updateSubtitleUI` 门控按钮、标题与设置复选框/提示；关闭字幕/翻译时强制停播并持久化关闭；`subtitle.js` 清洁配置时强制 `ttsEnabled = translateEnabled && ...`。
- **重复词折叠**：`renderer/tts-player.js` 新增 `collapseRepeatedSpeech()` 与词元化（CJK 单字 + 拉丁词），折叠重复短语（最长 16 词元）与重复词、保留中文叠词（妈妈/看看，哈哈哈→哈哈）；`handleResult`、`prefetchTranslation`、`normalizeSpeechText` 均基于折叠文本，字幕显示不变。
- **原声音量控制**：设置弹窗 TTS 区域新增 `subtitleOriginalVolume` 滑块（实时同步 `setPlayerVolume`）与 `subtitleOriginalZeroBtn`「原声 0」按钮；播放器控制栏新增紧凑 `volumeZeroBtn`；`updateVolumeUI` 同步滑块/标签/高亮；`setPlayerVolume(value>0)` 自动解除静音。
- **队列与预取提速**：`MAX_QUEUE=1` latest-wins（积压直接丢旧句）；`prefetchTranslation` 允许在当前句播报/排队时执行，450ms 节流、单请求在途、与当前/排队/上一句去重。
- **系统本地 TTS**：`subtitle.js` 允许 `ttsProvider: 'edge' | 'system'`；`tts-player.js` 支持 `speechSynthesis` 分支（`pickSystemVoice` 按语言匹配音色、`listSystemVoices` 列表、语速 `1+rate/100`、音量 0–1、切换/停止时 `cancel`）；设置新增「语音引擎」下拉、系统音色列表、试听（`testSystemTtsVoice`）与 `voiceschanged` 刷新；主进程/缓存仍只用于 Edge。
- **测试**：新增 `tests/v171-features.test.js` 4 条；`tests/v170-features.test.js` 同步 queue/latest-wins 与 TTS 清洗断言；Windows 107 pass / 0 fail，Linux 106 pass / 1 skipped；Windows 源码与打包版 Electron 探针通过（门控/归零/系统试听/持久化），Linux/macOS asar 均含 1.7.1 新字段且无字幕模型。

## 14. 1.7.2 Whisper 语种误判交叉纠正（2026-12-25）

- **问题链**：`accurate` = Whisper base；`pumpWhisperQueue` 原先把首句 `result.language` 写入 `sessionLanguage` 并锁定后续所有句子的 `language`。动漫/音乐短句被误判 `zh` 后，后续日语语音全按中文转写；`isTargetPassThrough` 见 `language=zh` 且文本主要为中文便直通跳过翻译，`currentOverlayPayload` 输出原文=译文，`overlay.js` 去重后只显示一行怪异中文，原始语言字幕消失。
- **修复**：新增 `shouldUseSenseLanguageFallback(whisperLanguage, senseLanguage, senseText)`，仅在自动源语言、Whisper 为 `zh`（或空）、且同段 PCM 的 SenseVoice 结果为 `ja/ko/en/yue` 且文本有效时，用 SenseVoice 文本与语言覆盖 Whisper 结果；`pumpWhisperQueue` 交叉校验后再做音乐/噪声判断，`sessionLanguage` 仅在交叉纠正后或 Whisper `confidence >= 1.5` 时锁定；日志增加 `correctedFrom/conf/sense`。SenseVoice 解码原本已在 Whisper 路径为音乐检测执行，不新增推理请求。
- **验证**：`test_wavs_ja.wav` 实测 SenseVoice worker 返回 `language=ja`、文本为日语；Whisper 对同一清晰样本返回 `ja`、conf 6.98；单测 `tests/v171-features.test.js` 新增交叉回退/不覆盖 es/ca/空文本用例。

## 15. 1.8.0 安全边界、源健康度、EPG 刷新、看门狗与双细节地图（2026-12-26）

- **安全与资源边界**：
  - `stream-probe.js`：`fetchPublicText` 改用 `readResponseTextBounded` 流式读取，超 `maxBytes` 前取消并预检 `Content-Length`；`validateProbeUrl` 与 `isPrivateIPv4/IPv6` 补齐保留网段/NAT64/IPv4 映射 IPv6 与非法主机名校验。`server/core.js` 播放列表读取改用 `readStreamTextBounded`，`/stream` 与静态响应增加 `nosniff`、`Referrer-Policy`、`X-Frame-Options` 与 `CSP default-src 'none'; sandbox`。
  - `renderer/library-tools.js`：M3U 4MB / XMLTV 12MB 上限；`isUnsafeXmltv` 拒绝 DTD/ENTITY 并返回 `rejected`；`safeCodePoint` 保护数字实体；`subtitle.js` 外置 ASR 响应 1MB 上限 + 30s 超时；`tts-engine.js` WebSocket `maxPayload` 2MB、音频累计 8MB 上限。
  - `package.json` `overrides` 固定 `sharp@^0.35.6`、`tar@^8.2.1`（生产依赖 `npm audit` 0 漏洞）。
- **源健康度（新模块 `renderer/source-health.js`）**：纯函数 UMD，失败阈值 2，冷却阶梯 30 分钟→24 小时→7 天，成功清零；`sanitizeHealthMap` 上限 500 条并保留带 `lastError` 记录；`pickNextPlayable` 优先跳过冷却源，全部冷却时回退正常切换；`main.js` 在 `defaultState/loadState/state:set` 持久化 `sourceHealth`；`app.js` 按 attempt token 去重记录播放成功/失败，列表行显示冷却剩余，自定义源弹窗显示冷却统计与「重置源健康度」。
- **EPG 刷新**：`S.epgState`（idle/loading/ok/empty/error）、`epgError/epgChannels/epgLastAttemptAt/epgRefreshInFlight`；`loadEpgFromUrl`/`refreshEpgFromCache` 成功写缓存与状态，失败保留旧节目单并显示原因；`maybeAutoRefreshEpg` 每 60 秒检查、成功后 60 分钟触发后台刷新；`customEpgRefreshBtn` 手动刷新。
- **看门狗**：`subtitle.js` 的 `watchdogRestartSlot` 在 `requestSlot` 或 `waitForReady` 超时后终止并重启对应 worker，拒绝挂起请求，5 分钟窗口最多 3 次并在成功后清零；`renderer/tts-player.js` 用 `estimateSpeechTimeoutMs`（CJK 320ms/字、其它 110ms/字符，5–30s，按语速缩放）为 Edge Audio 与 `speechSynthesis` 设置超时，超时跳过当前句。
- **双细节地球仪**：`renderer/assets/countries.json`（1:50m 高细节，上游 `c559a6e`）与新增 `countries-world.json`（1:110m 世界概览），`loadMapData` 同时加载并 `globe.setCountries(S.countries, S.worldCountries)`；每个文件 177 features；`NOTICE.md`/`THIRD_PARTY_NOTICES.md` 记录来源。
- **可访问性与界面字号**：`appearance.uiScale` 支持 1/1.15/1.3，`applyAppearance` 写 CSS 变量 `--ui-scale`；频道列表可聚焦并维护 `aria-activedescendant` 指向 `station-row-<uuid>`；`#searchInput` 加 `aria-label`；主题弹窗新增 `#themeUiScale`。
- **CI 探针**：新增 `tools/electron-smoke.js`（spawn Electron → CDP 连接 → 校验 `window.__tvAtlas`、双地图、`TVSourceHealth`、uiScale、EPG/健康按钮、搜索标签、列表 tabindex，无异常退出），CI Linux 用 `xvfb-run` 执行；新增生产依赖 `npm audit` job。
