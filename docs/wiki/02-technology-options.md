# 02 · 技术选型与调研

## 1. 问题背景（1.1.3 的字幕延迟）

1.1.3 的字幕链路是“整句批处理”：

```text
系统回环音频 → 能量 VAD 等 600ms 静音（或 5.2s 上限）收句
             → Whisper base ONNX 整段识别（auto 语言还要额外 encoder+decoder 检测语言）
             → 非流式翻译（等完整译文，max_tokens=220，带前句上下文，超时 15s）
             → 渲染层一次性显示
```

端到端延迟约 2–8 秒：收句前用户听不到字幕；识别完才开始翻译；翻译完才上屏。

用户提出的思路：**“视频与播放不同步、整体预先播放翻译、后台先播、用户看缓存”是否可行？**

### 可行性分析

| 播放源 | 能否预读未来音频 | 结论 |
| --- | --- | --- |
| 可控 HLS / 本地播放器 | 可以延迟画面 1.5–2s 播放，后台先解码音频并预翻译，用缓存字幕对齐 | 可行，但只对自有播放器有效；延迟等于预取窗口，且直播切台/回看需重新同步 |
| YouTube iframe / 系统回环音频 | 只能采集“此刻正在播放”的声音，无法预读未来 | 不可行；单纯做字幕缓存不能降低当前语音的字幕延迟，只能显示旧内容 |

因此，“预播放缓存”无法覆盖当前桌面端的 YouTube 与系统回环采集场景。根治方向是缩短每段音频到字幕上屏的时间：**增量识别 + 稳定前缀 + 流式翻译**。对自有 HLS 播放器，未来可把“预延迟 1–2s + 后台预翻译”作为可选增强，但不是本版重点。

## 2. GitHub 调研对比

调研时间：2026-12。关注点：本地免费/离线优先、CPU 可跑、与 Electron/Node 集成成本、增量识别与流式翻译能力、开源协议是否可被 MIT 项目复用。

| 项目 | 技术栈 | 协议 | 关键能力 | 评估与取舍 |
| --- | --- | --- | --- | --- |
| [TheDeathDragon/LiveTranslate](https://github.com/TheDeathDragon/LiveTranslate) | Python / PySide6 | MIT | Windows 系统音频 → VAD → sherpa-onnx SenseVoice int8（纯 CPU）→ LocalAgreement 增量识别 → OpenAI 兼容 LLM 流式翻译；支持本地 llama.cpp | 与需求最接近，算法路线直接借鉴/移植：SenseVoice int8 + LocalAgreement + 流式 LLM 翻译 |
| [XimilalaXiang/DeLive](https://github.com/XimilalaXiang/DeLive) | Electron + TypeScript | Apache-2.0 | 系统音频采集、悬浮字幕窗、14 种 ASR Provider、本地 whisper.cpp/FunASR-SenseVoice 管理 | Electron 集成与字幕窗参考价值高；本地 FunASR 为窗口批处理且依赖 Python 服务，不采用 |
| [QuentinFuxa/WhisperLiveKit](https://github.com/QuentinFuxa/WhisperLiveKit) | Python | Apache-2.0 | SimulStreaming / AlignAtt / WhisperStreaming / LocalAgreement，NLLB 翻译 | 流式策略前沿，但 Python 服务不适合塞进单文件 Electron；LocalAgreement 思路已足够 |
| [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | C++ / 多语言绑定 | Apache-2.0 | 原生 Node 包 `sherpa-onnx-node` 提供 Windows x64 预编译，支持 SenseVoice、流式 Zipformer/Paraformer、VAD | **采用**：离线 CPU 推理快、Node 原生绑定、许可兼容 |
| [FunAudioLLM/SenseVoice](https://github.com/FunAudioLLM/SenseVoice) | 模型/代码 | 代码 MIT；权重 FunASR Model License v1.1 | SenseVoiceSmall 支持中/英/日/韩/粤，CPU 推理很快 | **采用模型**：官方权重允许合规商用，需保留模型名与出处；协议全文入库 |
| [SakiRinn/LiveCaptions-Translator](https://github.com/SakiRinn/LiveCaptions-Translator) | C# | Apache-2.0 | 利用 Windows 11 LiveCaptions 做 LLM 翻译，延迟极低 | 依赖 Windows 11，本机构建机为 Windows 10（19045）不可用 |
| [ACAne0320/Tomoru](https://github.com/ACAne0320/Tomoru) | Go | GPL-3.0 | 跨平台双语字幕，支持“先翻前半句、句末补全” | 协议与 MIT 项目不兼容，仅参考“部分句翻译 + 最终覆盖”思路，不复制代码 |
| [yuxino/Mimi](https://github.com/yuxino/Mimi) | Rust / Tauri | MIT | 云服务 BYOK 字幕 | UI/权限参考；依赖云 API，不是本地免费路线 |
| [VUILabsAI/Luna-Translator](https://github.com/VUILabsAI/Luna-Translator) | TypeScript | Apache-2.0 | Luna/OpenAI/Gemini Live 云 API | 不适合本地免费/离线方案 |
| [KoljaB/RealtimeSTT](https://github.com/KoljaB/RealtimeSTT)、[ufal/whisper_streaming](https://github.com/ufal/whisper_streaming) | Python | Apache-2.0 / MIT | RealtimeSTT、LocalAgreement 流式 | 仅作为 LocalAgreement 算法与分段策略参考 |
| abb128/LiveCaptions、collabora/WhisperLive、SYSTRAN/faster-whisper、ggml-org/whisper.cpp、FunASR | 多种 | 多样 | Linux/GPL 或 Python 服务或全量框架 | 不适合单文件 Electron 或协议/部署成本高，未采用 |

### 结论

1. 在不引入 Python 服务、不改动上游协议的前提下，**sherpa-onnx-node + SenseVoiceSmall int8 + LocalAgreement + OpenAI 兼容流式翻译**是当前最贴合的组合。
2. Whisper 不删除：作为多语言/高准确整句回退（`accurate` 模式及非中英日韩粤语言自动回退），保留 1.1.3 已有资产与用户熟悉的模型选择。

## 3. 模型与推理基准

模型：`csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17`（int8 ONNX，约 228 MB），通过 hf-mirror 下载；下载脚本 `tools/fetch-sensevoice-model.js` 同时写入 FunASR 模型协议。

本机 CPU 4 线程、`sherpa-onnx-node@2.0.4` 实测解码：

| 音频 | 时长 | 解码耗时 |
| --- | --- | --- |
| 中文 test_wavs_zh | 5.59s | 254–276ms |
| 英文 test_wavs_en | 7.15s | 337–353ms |
| 日文 test_wavs_ja | 7.20s | 351ms |
| 截断前缀 0.8–4.0s（增量场景） | — | 67–200ms |

前缀解码结果随时间逐步增长（例如中文从“开饭时间”→“开饭时间早上9点至”），证明 LocalAgreement 可行。

## 4. 实时字幕方案与关键参数（1.2.0 → 1.2.6）

### 4.1 双引擎

| 模式 | 何时使用 | 引擎 | VAD |
| --- | --- | --- | --- |
| `auto`（默认） | 中/英/日/韩/粤且引擎正常 | SenseVoice int8 | 实时参数（1.2.5）：预卷 4 帧、静音 280ms、最长 3.4s、部分解码 420ms/280ms、提前收句需静音 ≥256ms |
| `auto` 回退 | 其他语言，或 SenseVoice 加载失败 | Whisper base ONNX q8 | 准确参数：预卷 7 帧、静音 600ms、最长 5.2s |
| `realtime` | 强制低延迟 | SenseVoice（失败时回退 Whisper） | 实时参数 |
| `accurate` | 强制整句准确 | Whisper（失败时回退 SenseVoice） | 准确参数 |

### 4.2 LocalAgreement 稳定前缀

- 部分解码结果先清洗（去首尾空白、限制 300 字、噪声过滤）。
- 相邻两次假设 `prev` 与 `curr` 取最长公共前缀；纯 ASCII 且当前字符仍在同一单词内时退回到上一个空格，避免把半个英文单词送翻译。
- `committedText` 只增不减（最终句末由整句解码覆盖修正）；1.2.3 修复 SenseVoice 自动句末标点导致的假句号滞留：新 agreement 等于 `committedText` 去掉末尾句末标点时，将 `committedText` 收缩到新 agreement。
- **提前收句（1.2.3；1.2.5 门槛 256ms）**：部分结果到达时若当前静音 ≥256ms 且稳定前缀/当前 partial 以句末标点结束，立即发起最终解码；1.2.3 用 224ms，1.2.5 在异步翻译负载下实测会在 224ms 边界竞争误切日文短句，故调至 256ms；无静音门槛（64ms）会把英文一句误切为三段，必须保留静音门槛。
- 中文/粤语部分文本直接作为大字译文显示；英文等其他语言把完整分句/稳定前缀发送到流式翻译（1.2.5 起默认 `early` 还会为无标点 CJK 前缀发一次草稿预览）。

### 4.3 流式翻译与调度

- `POST {baseUrl}/chat/completions`，`stream:true`、`temperature:0`、`max_tokens:140`、`chat_template_kwargs:{enable_thinking:false}`。
- 增量解析 SSE `data:` 行；支持服务端返回整段 JSON 的降级路径；节流约 60ms 推送 `subtitle-translation`，避免高频重绘。
- **完整分句（1.2.3）**：部分翻译只发送稳定前缀中已闭合的分句（逗号/分号/冒号/句内句末标点）；位于整段末尾的句末标点（SenseVoice 自动补的句号）不作为分句边界；无标点长句 ≥12 英文/数字词或 ≥24 CJK 单位才兜底整段预览；短半句不送译，等待句末最终翻译。
- **尽早草稿预览与句末投机翻译（1.2.5）**：
  - 背景：1.2.4 真实日志中 23 个 utterance 有 12 个触达 3.4s 上限、`translate partial ok` 0 次；韩语/日语连续语音几乎无标点，完整分句门控完全不触发，首条译文要等 3.5–4s。
  - 草稿预览：`previewMode` 默认 `early`；闭合分句优先（`draft:false`），没有闭合分句时对 CJK 单位 ≥4 的稳定前缀返回 `{draft:true}`；**每个 utterance 最多一个早期草稿**（早期尝试“稳定 ≥200ms”门槛不可行：连续语音中 committed 每 280–330ms 更新并重置计时，永不触发，故删除时间门槛）；英文等拉丁前缀不做早草稿（A/B 中英文半句 `And presented him with.` 被模型脑补为“然后把他带了过来。”）；草稿事件带 `provisional:true` 并进入现有 KV 缓存；`clause` 模式保留 1.2.4 行为。
  - 收句上限 A/B：把 `maxUtteranceMs` 3400→2800 虽让日文首译文更快，但长句被中间截断、第二段丢失“50円の学校販売の”上下文，译文变成“如果不带的话，需要支付五十日元作为学校费用。”+“买我的面包。”，请求数升到 11；**保留 3400ms 上限**，靠草稿与投机翻译提前上屏，句末完整结果仍由上限/静音兜底。
  - 投机翻译：`finishUtterance` 中止部分翻译后、发起最终 ASR decode 前，用 `lastHypothesis || committedText` 并行请求翻译（`partialDone` 且文本匹配时直接复用已有部分译文作为 speculative）；最终文本与 speculative 候选经 `normalizeComparableSource` 一致时等待并复用（`canReuseSpeculativeTranslation` 校验），写最终缓存与 `previousPair`；不一致/失败/丢弃/切会话时 `cleanupSpeculativeTranslation` abort；日志 `translate speculative ok/failed` 与 `translate final speculative reused`。
  - 实测（真实 SenseVoice + LM Studio `hy-mt2-1.8b`，100ms 切片 e2e）：日文 7.2s 首条译文 4485→1690ms、最终 4383/7054ms、请求 4 次（2 draft + 2 speculative 全复用），最终译文质量与基线一致；韩语 7.8s 首条 4000→1374ms、最终 4071/7787/7834ms、请求 6 次（2 draft + 2 speculative 未命中取消 + 2 最终），最终译文与基线一致；`clause` 模式无 draft、请求 2 次与 1.2.4 一致。
- **门控与 supersede（1.2.2）**：英文首发 ≥2 词（或 ≥8 字符），CJK 首发 ≥4 单位；后续增量 ≥2 英文/数字词或 ≥3 CJK 单位才重译；旧部分请求已有可见译文且启动 ≥120ms、新前缀达标时 abort 旧流并发最新前缀，旧回调做 controller 身份校验；同一失败前缀记录 `partialFailedSource` 防止重试风暴。
- **句末与复用（1.2.2/1.2.3）**：句末最终解码取消在途部分请求，先中文直通、最终缓存、规范化文本复用 `canReusePartialTranslation`，再发最终整句翻译；保留上一句 `{source, translation}` 作为上下文（不进缓存 key），新会话/配置变更时清空上下文。
- **持久化翻译结果缓存（1.2.4）**：独立 `translation-cache-store.js`——内存 LRU 512 + SQLite 持久化 KV（默认，Electron 45 内置 `node:sqlite`，`<dataDir>/translation-cache.sqlite`，WAL，TTL 30 天 / 50,000 条 / 50MB，按 `last_hit_at` LRU 清理） + 可选 Redis（`ioredis`，key=`tvatlas:tr:v1:`+sha256(缓存 key)，`EX` TTL，失败 30 秒内跳过并回退本地）；查询顺序 memory → Redis（仅 Redis 模式）→ SQLite；写入同时落本地（Redis 模式也写本地兜底）；key=`v2|zh-Hans|p1|baseUrl(去尾斜杠)|model|normalizeComparableSource(text)`，并校验 `source_norm`；只缓存成功非空译文，不缓存失败/取消；不随 `resetSession` 清空，模型/接口/目标语言/提示词版本变化自然换 key；损坏库及 `-wal`/`-shm` 改名 `.corrupt-<ts>` 保留；设置页可切换 `sqlite` / `memory` / `redis`、查看统计并清空缓存。部分/最终命中直接复用（0 上游请求、日志带 `layer=sqlite|memory|redis`）；key 不含上一句上下文，`temperature=0` 下同句译文通常稳定。
- 中文直通：字符占比满足 `cjk >= 2 && kana == 0 && cjk >= latin` 且语言为 zh/yue/未知时，不调用翻译接口。

### 4.4 翻译 KV 缓存调研与取舍（1.2.3 → 1.2.4）

需求演进：1.2.3 先实现“同样内容不二次翻译”的进程内结果 LRU；1.2.4 用户进一步澄清想要 **“类似 Redis 的 KV 缓存”**——持久化、重启应用后仍命中、跨采集会话复用，而不是 LLM 服务端 KV cache；并指定参考 `dlsandy/Transub-Player`，同时调研 GitHub 现有方案。

调研对象与结论：

| 项目/方案 | 做法 | 协议/限制 | 借鉴与结论 |
| --- | --- | --- | --- |
| [dlsandy/Transub-Player](https://github.com/dlsandy/Transub-Player) | 按媒体路径 SHA1 前 12 位分目录，`目标语言.cache.json` 实际存 `Start\\tText\\tZh` TSV；打开媒体读回内存，临时文件 + File.Move 原子替换；写前校验目标文字 | GitHub 未声明许可证（license API 404），不可复制代码 | 只借鉴“持久化 + 原子写入 + 目标语种校验”思路；其按媒体隔离无法跨视频/频道复用，且无 TTL/上限/并发与模型维度，不采用文件方案 |
| [ardadursun1/real-time-translator](https://github.com/ardadursun1/real-time-translator) | 内存缓存 + SQLite WAL 异步落盘 + RapidFuzz ≥90% 模糊匹配、2500 条 LRU、`data/cache.db` | MIT | 验证“内存 + SQLite WAL”在实时字幕场景可行；未采用模糊匹配，避免译文串句误命中 |
| [DarlingGoose/LST](https://github.com/DarlingGoose/LST) | IndexedDB 按 service+video+model+target+文本存储，LRU，写/读前校验目标文字 | MIT | key 包含模型与目标语言、写入前校验维度值得借鉴，已纳入 v2 key 与 `source_norm` 校验 |
| [rockbenben/subtitle-translator](https://github.com/rockbenben/subtitle-translator) | 逐行 IndexedDB / CLI JSON 缓存，支持断点续译 | MIT | 批量字幕离线场景；实时字幕无“逐行任务表”，不直接采用 |
| [yubinkim444/llm-cache-proxy](https://github.com/yubinkim444/llm-cache-proxy) | localhost 代理单 SQLite 缓存 OpenAI/Anthropic 响应，支持 TTL、`X-LLM-Cache: HIT\\|MISS`、bypass/extra-key header | MIT | 证明本地 SQLite 缓存 LLM 响应可行；额外 HTTP 代理层会增加部署与故障点，直接在主进程内嵌 store 更简单 |
| [zilliztech/GPTCache](https://github.com/zilliztech/GPTCache) | 向量/语义相似缓存 | Apache-2.0；依赖 embedding 与向量库 | 过重，且实时字幕语义相似可能把不同台词错误合并，不采用 |
| Redis / LiteLLM 缓存 | 服务端共享 KV/响应缓存，多实例复用，TTL/LRU 由 Redis 管理 | 需额外部署 Redis | 作为 **可选共享后端** 支持（`cacheBackend=redis`）；默认不强制外部 Redis，不可用时自动回退本地 |

候选方案对比：

| 方案 | 原理 | 可控性/失效 | 本项目取舍 |
| --- | --- | --- | --- |
| LLM 服务端 KV cache（llama.cpp / LM Studio） | 复用相同前缀 token 的注意力 KV，减少 prefill | OpenAI 兼容接口无直接开关/清空字段；服务端自动管理 | 保持固定系统提示词前缀便于服务端复用；不承诺具体加速 |
| 内存 LRU（1.2.3 已有） | 按 `baseUrl+model+归一化原文` 缓存在进程内，512 条 | 完全可控，命中 0 请求；重启丢失 | **保留为 L1 热缓存** |
| SQLite 持久化 KV（1.2.4 默认） | `node:sqlite` 单文件数据库，WAL、事务 upsert，TTL/条数/体积 LRU | 跨重启、跨采集会话；可清空/改仅内存；损坏改名保留；Electron 45 内置零原生依赖 | **采用为默认后端**：数据不出本机，满足“类似 Redis 的 KV”重启仍命中 |
| 可选 Redis 后端（1.2.4） | `ioredis`，key 加前缀与哈希，值为译文字符串 + `EX` TTL | 多设备/多实例可共享；需 Redis 服务；失败自动回退本地 | **采用为可选后端**：`cacheBackend=redis` + `redisUrl`，同时写本地 SQLite 兜底 |
| 按媒体文件缓存（Transub-Player 风格） | 每个媒体一个缓存文件 | 不能跨视频/频道复用；文件分散难管理 | 不采用 |
| 语义/模糊匹配缓存 | embedding 或字符串相似度 | 有把不同台词误合并风险，依赖重 | 不采用；只做归一化文本精确匹配 + `source_norm` 防碰撞 |

关键设计取舍（1.2.4）：

- **为什么用 `node:sqlite` 而不是 better-sqlite3/LevelDB**：Electron 45 实测内置 Node 24.24.0 + SQLite 3.54.1，`node:sqlite` 可直接 `require`，无需原生模块 rebuild，不增加打包体积；统一打包 Win/Linux/macOS 时也少一个原生依赖。开发用 Node 22/24 会出现 ExperimentalWarning，可忽略。
- **key 维度升级为 v2**：加入 `targetLang` 与 `promptVersion`，从 1.2.3 的 `v1|baseUrl|model|text` 升为 `v2|zh-Hans|p1|baseUrl|model|text`；模型/接口/提示词/目标语言任一变化不会误用旧译文；同时存 `source_norm` 并在命中时二次校验，防“归一化后相同但原文不同”或哈希碰撞式误命中。
- **边界与清理**：默认 30 天 TTL / 50,000 条 / 50MB；每 64 次写入维护一次（打开时也维护）；按 `last_hit_at` 优先保留最近命中；超体积时按最旧 10% 批量删除并 `wal_checkpoint(TRUNCATE)`；`clear` 使用 `VACUUM` + `wal_checkpoint(TRUNCATE)` 回收文件空间。损坏文件不删除而是改名保留，符合数据安全约定。
- **为什么不默认强制 Redis**：桌面单机用户不应被迫部署 Redis；默认 SQLite 已满足重启命中与跨会话复用；Redis 仅作为共享/多设备扩展，并配 180ms 命令超时、30 秒失败退避和本地 SQLite 兜底。
- **隐私**：字幕原文与译文落盘属于字幕内容持久化；提供“仅内存”模式和“清空翻译缓存”按钮；文档明确 `translation-cache.sqlite` 位置，不在日志打印 `redisUrl`/API Key。
- **不能混淆**：应用层结果缓存消除的是“完全相同的整句/分句再次请求”，不等同于减少单次长 prompt 的 KV 计算；两者互补。
- **1.2.8 更新**：用户反馈 UI 长时间统计为 0 且缓存似乎没用上，排查出 async `stats()` 未 await、草稿与 3 字碎片落盘污染缓存等问题，key 升至 `v3|zh-Hans|p1|baseUrl|model|g<glossaryHash>|NFKC归一化原文`；无术语表时兼容读透旧 v2 行并异步迁移到 v3（详见第 6 节）。

### 4.5 暂缓的方案

| 方案 | 暂缓原因 |
| --- | --- |
| 流式 Zipformer / Paraformer 原生流式模型 | 可进一步降低首字延迟，但多语言（尤其日/韩）覆盖不如 SenseVoiceSmall；当前 SenseVoice 前缀解码实测已足够低延迟，先保持单模型简单性 |
| NLLB / 本地 llama.cpp 翻译（LiveTranslate 路线） | 当前用户使用 OpenAI 兼容的 Qwen4 / LM Studio，流式 LLM 质量更好；本地翻译可未来作为免 API 选项 |
| HLS 延迟播放预缓存 | 只对自有 HLS 播放器有效；YouTube iframe 与系统回环不可预读，留待未来可选功能 |
| Windows 11 LiveCaptions 集成 | 构建机 Windows 10 不可用；跨版本兼容性差 |
| 桌面端 Linux/macOS 字幕 | 采集与模型分发需另做，当前实时字幕仍仅 Windows |
| 更早的 2800ms 切句上限 | 1.2.5 实测会截断长句丢上下文导致译文变差、重译请求飙升，已否决 |
| 语言感知的停止词/标点预测或原生流式模型 | 1.2.8 部分落地：文本完整度规则（日/韩终结形式、续接助词、英文虚词）+ Smart Turn v3.2 语义端点混合；原生流式 Zipformer/Paraformer 仍未采用 |
| 语义/模糊翻译缓存 | 字幕台词相近但语义不同的情况可能误命中，且需要 embedding/向量库；1.2.4 先用归一化精确匹配 + `source_norm` 校验 |
| 按媒体文件缓存（Transub-Player 风格） | 不能跨视频/频道/直播复用，文件分散；也不便统一 TTL/容量/清理 |
| 累计短语包/常用语预热 | 1.2.6 落地内置短语包 + 用户目录扩展（155 条自写套话）；1.2.7 扩充到 825 条（ja 327 / ko 244 / en 254），均自写整理、不打包版权字幕语料 |

## 5. 开源翻译字典 / 记忆库技术评估（1.2.6）

1.2.5 把首条译文压到约 1.3–1.7s 后，剩余开销几乎全在“每句都要等模型”。用户提问：能否用现成的开源翻译字典/记忆库技术提速？

| 方案 | 形态 | 许可 | 对实时字幕的适用性 | 结论 |
| --- | --- | --- | --- | --- |
| 自建精确短语包（JSONL） | 源文 → 译文，精确查表 | 自写，MIT | 命中 0 请求、0 延迟，适合寒暄/开场/结束/新闻播报/广告衔接等高频套话；覆盖率取决于整理量 | **采用**（1.2.7 内置 825 条 + 用户可扩展） |
| 术语表 Glossaries + 占位符保护 | 专名替换 `⟦G1⟧` 后翻译再还原 | — | 防模型改写人名/台名，不降低延迟但提升一致性 | **采用** |
| 翻译记忆库（TM，OmegaT / Translate Toolkit 思路） | 模糊匹配历史句对 | OmegaT GPLv3、TT GPL | 思路可用（短句规范化 + 相似度阈值），但代码集成会传染 GPL，且长句模糊匹配易误命中 | **借鉴思路、不集成代码**；仅对 ≤24 字符短句做 ≥0.94 近似 |
| CC-CEDICT | 中英词条词典 | CC BY-SA 3.0 | 逐词直译词序不可用，无法产出可读句；打包需署名并同方式共享 | **不采用**（可离线人工参考） |
| JMdict | 日英词条词典 | CC BY-SA 4.0 | 同上，且日→中需二次转译 | **不采用** |
| Apertium | 规则/统计机器翻译引擎 | GPL | 需语言对规则包，日中韩质量不如 LLM，替换现有链路成本高 | **不采用** |
| Moses / Argos Translate | 传统 SMT / 轻量 NMT | LGPL / 模型各异 | 需额外模型与内存，质量与流式性弱于 hy-mt2 | **不采用** |
| LibreTranslate | 自托管翻译 API | AGPL | 又引入一个服务依赖，延迟不优于本地 LLM | **不采用** |
| 语义/向量缓存 | embedding 近义命中 | 视实现 | 台词相近但语义不同时误命中风险高 | **不采用** |

### 1.2.6 的查找层级（1.2.7 更新候选上限）

```text
归一化原文（NFKC + 小写 + 去空白标点）
  → 1) 精确：lang|norm 命中
  → 2) 全表唯一源命中（ASR 语言判错也能救）
  → 3) 多语言候选：按 lang → any 收敛；仍歧义则放弃（不猜）
  → 4) 重复音折叠后再精确（시청해해주셔서 → 시청해주셔서）
  → 5) 短句近似：norm ≤24 字符、长度差 ≤2、候选 ≤600（1.2.7 由 240 上调）、相似度 ≥0.94
  → 6) 现有 KV 缓存（SQLite / Redis / 内存）
  → 7) LLM 流式翻译（带术语占位符还原）
```

阈值依据：真实韩语 e2e 中 ASR 多出一个“해”使相似度为 15/16 = 0.9375，低于 0.94 未命中；下调到 0.93 会让 14 字句的 1 字差异（13/14 = 0.929）也命中，误配风险上升，因此**不下调阈值，改用重复音折叠**这一更窄的规则兜住 ASR 叠字。长句永不参与模糊匹配。

内置包只收录自写的高频套话：1.2.6 为 155 条（ja 61 / ko 51 / en 43），**1.2.7 扩充到 825 条（ja 327 / ko 244 / en 254）**，新增寒暄/客套/致谢道歉/指令回应/日常问答/新闻播报/天气灾害/YouTube 订阅点赞与结束语/广告衔接/体育娱乐反应等类别；明确不打包任何影视字幕语料。扩充与校验走 `tools/build-dictionary-pack.js`（TSV/JSONL → JSONL，含语言/来源字段与重复、非法行校验）。候选上限随条目池从 240 调至 600；无语言提示的全表近似未命中实测 500 次约 1ms，性能可忽略。

## 6. 缓存治理与语义断句（1.2.8，2026-12-19）

### 6.1 问题与调研起点

- 用户反馈：设置页缓存“感觉没用上”，放了一段时间也没看到数据；同时“翻译还是不太理想有延迟”，要求优化音频断句规则、判断完整句子。
- 代码排查结论：
  1. `getCacheStats` 是同步函数却拿到 `translationCacheStore.stats()` 返回的 Promise，展开后所有计数都是 `undefined/0`，UI 永远显示 0——统计本身坏了，不是缓存完全没写入。
  2. 1.2.5 的 `early` 草稿 partial 也写持久化缓存，且归一化长度没有下限，3 字碎片（如 `去죠。`）和只出现一次的不稳定半句都会落 SQLite，占用条目、拉低真实复用率；用户库中历史 439 条里大量是 ≤5 字碎片。
  3. key v2 不含术语表内容：同一句在术语表变化前后可能误用旧译文；归一化未做 NFKC，全角/半角变体不能共用缓存。
  4. 部分/最终/speculative 可能对同一规范化文本并发请求翻译模型，存在重复计算。
  5. 断句只有固定静音 280ms + 固定 3.4s 上限：日/韩短句常被自动补出的句号误切，长韩语句在 3.4s 硬切丢上下文；停顿后缺少“这句话是否说完了”的语义信号。
- 外部参考结论（复用第 2、4 节调研）：
  - `Transub-Player`（无许可证）只借鉴持久化与目标语检查，不复制代码、不采用按媒体缓存。
  - `real-time-translator` / `LST` / `llm-cache-proxy` 验证内存 + SQLite WAL / key 维度（模型、目标语言）/ 命中标记可行；1.2.4 已落地。
  - GPTCache 等语义/向量缓存、模糊缓存仍不采用：实时台词近似但语义不同会误命中。

### 6.2 缓存方案对比与取舍

| 方案 | 做法 | 评估 | 结论 |
| --- | --- | --- | --- |
| 只修 `await stats()`，保持 v2 key | 最小改动 | 草稿/碎片仍污染持久化、术语表变化仍可能误命中、并发仍重复请求 | 不够，否决 |
| 直接切 v3，丢弃旧缓存 | 改 key，不读旧行 | 实现简单，但用户已有 SQLite/Redis 行升级后全部失效，违背“复用已有数据” | 否决（不主动删旧行） |
| v3 + 旧 v2 读透迁移 | v3 未命中且无术语表时按旧 key 查 SQLite/Redis，命中后异步写 v3 | 旧数据继续可用；有术语表时跳过旧行避免绕过术语保护；无双写负担 | **采用** |
| 草稿 partial 只内存 | `{memoryOnly:true}` 只读写 LRU，不落 SQLite/Redis | 草稿瞬时存在，落盘价值低且制造无效条目 | **采用** |
| 归一化长度 <4 不落盘 | `MIN_PERSIST_CACHE_CHARS=4` | 3 字级碎片几乎不跨句复用，落盘只增噪声；仍可内存命中 | **采用** |
| 同 key 并发单飞 | `createTranslationSingleflight` 合并 in-flight promise | 消除 partial/speculative/final 重复请求；每个调用方仍收到流式增量 | **采用** |
| Redis 作为默认 | 外置服务 | 单机桌面不应强制部署；保留可选共享后端与本地 SQLite 兜底 | 继续可选，不默认 |
| 语义/向量缓存、按媒体文件缓存 | embedding 或按视频分文件 | 误命中风险 / 无法跨频道复用 | 不采用 |

缓存 key v3：`v3|zh-Hans|p1|<baseUrl>|<model>|g<glossaryHash>|<NFKC+小写+去空白标点原文>`。`glossaryHash` 为术语表内容 SHA-256 前 12 位，空为 `none`；接口、模型、目标语言、提示词版本、术语表任一变化自然隔离；旧 v2 行（无术语表时）按旧的无 NFKC 归一化计算 `v2|...` 再查一次，迁移日志 `translate cache migrated v2->v3`。统计新增 `cumulativeHits`（累计命中次数）与 `hitRows`（发生过命中的条目数），UI 同时显示“磁盘累计命中 X 次 / Y 条”，弹窗打开期间 2 秒静默刷新。

### 6.3 断句方案对比（文本规则 vs 语义端点模型）

| 方案 | 原理 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- | --- |
| 固定静音 280ms + 固定 3.4s 上限（1.2.5–1.2.7） | 能量 VAD 达到阈值即切 | 简单、零额外模型、延迟确定 | 短句易被自动标点/气口误切；长句被 3.4s 硬切；无“是否说完”语义判断 | 基线，需改进 |
| 仅文本完整度规则 | 句末标点、日/韩终结形式、续接助词/连接词、英文虚词结尾打分 | 零模型开销，强完整句可立即收句 | 依赖 ASR 文本质量；无标点/识别漂移时会误判；语言规则需持续维护 | 作为快速通道与回退 |
| Smart Turn v3.2 ONNX（语义端点） | 输入最近音频窗口预测“话轮是否结束”概率 | 多语言（23 语含中/日/韩）、利用声学+语义、对无标点语言更稳；int8 11.1MB | 需原生 onnxruntime 与模型文件；增加推理开销；概率阈值需校准 | **采用为停顿信号**，与文本规则混合 |
| 原生流式 Zipformer/Paraformer 的端点能力 | 模型内部带 endpoint | 端到端 | 多语言覆盖与现有 SenseVoice 生态整合成本高，需重新验证识别质量 | 暂缓，继续观察 |

**为什么选 Smart Turn v3.2**：
- 上游 `pipecat-ai/smart-turn-v3`（BSD-2-Clause，允许商用与再分发，需保留版权与许可文本），`soniqo/Smart-Turn-v3.2-ONNX` 提供 int8 ONNX（11,123,370 bytes，SHA-256 `00CD1315...8EA31`），输入 `audio [1,128000]` float32 8 秒窗口（最新音频放在尾部、前端补零），输出 `probability`，内嵌 Whisper log-mel 特征，无需额外特征工程。
- 许可合规：`licenses/Smart-Turn-BSD-2-Clause.txt` 入库并在 `THIRD_PARTY_NOTICES.md` 署名；模型目录内的 `LICENSE` 随 `extraResources` 打进 `resources/smart-turn/models/LICENSE`；模型权重不进 Git，由 `npm run model:fetch:smart-turn` 下载校验。
- 实测语气概率（`smart-turn-probe.js`，真实测试 wav 取 25/50/70/85/100% 位置）：`pack_ja` 70/85/100% = 0.174/0.009/0.966；`pack_en` 100% = 0.987；`ko_live` 100% = 0.956，句末显著升高、句中停顿通常低，阈值 0.5 区分度可用。

### 6.4 最终混合端点策略（1.2.8）

| 参数/信号 | 值 | 作用 |
| --- | --- | --- |
| 基础静音端点 `silenceEndMs` | 280ms（SenseVoice） | 到达后开始评估，不再无条件立即切句 |
| 提前收句静音门槛 `EARLY_FINALIZE_MIN_SILENCE_MS` | 256ms | 仅当评估为 `complete && strongEnding` 才提前触发最终解码 |
| 继续等待上限 `incompleteSilenceEndMs` | 900ms | 文本未完成时等待说话人续接 |
| 不确定上限 `ambiguousSilenceEndMs` | 600ms | 文本不确定（如带自动句号但弱结尾）时等待 |
| 句长软上限 / 延展上限 | 3400ms / 5200ms | 仅续接型 incomplete 可延长，其余 3.4s 收句；Whisper 仍 5200ms/600ms |
| Smart Turn 预算 | 220ms | 超时/加载/失败回退文本规则，不阻塞端点；pending 另有 220ms `setTimeout` 唤醒，兼容音频一次性推送/停止 |
| Smart Turn 阈值 | `prob>=0.5` 判结束；`prob<0.35` 才延长弱完整句 | 概率在 0.35–0.5 之间保守等待，减少误切 |
| 音频窗口 | 末尾最多 8s（128000 samples） | 旧音频前端补零，不截断最新语音 |

流程：280ms 停顿 → 强完整句立即收句（`silence_complete`）；否则进入 pending，同时跑 Smart Turn 与文本规则：未完成等 900ms、不确定等 600ms 或 `turn>=0.5`、完整弱结尾仅在 `turn<0.35` 延长；说话恢复则清除 pending 合并跨短停顿；`finishUtterance` 记录 `reason=` 供排查。Whisper 整句模式不做文本评估，保持 `silence` 端点。

关键取舍：
1. **文本规则与语义模型互补而非二选一**：强完整句走文本快通道零等待；难判断的停顿才用 Smart Turn；模型不可用自动回退，保证离线/加载失败仍可用。
2. **不做激进切句换延迟**：此前 2800ms 硬上限会截断长句导致译文变差、请求增加；1.2.8 改为软上限，只在文本显示“话没说完”时延到 5.2s。
3. **不把停顿判断绑到翻译模型**：翻译用小模型（hy-mt2）延迟低但不可靠地判断句子是否结束；端点专用模型更轻更稳。
4. **加载顺序约束**：主进程只加载 `onnxruntime-node`，不加载 `sherpa-onnx-node`；测试脚本若同时用 sherpa 读 wav，必须先 require onnxruntime，再 require sherpa，避免 Windows DLL 冲突。

### 6.5 默认翻译模型切换为 `hy-mt2-1.8b`（1.2.9）

- 背景：1.2.2–1.2.8 的调度优化、草稿/投机翻译、短语包与 e2e 验证实际都围绕本机 LM Studio + `hy-mt2-1.8b` 展开，但 `DEFAULT_SUBTITLE_CONFIG.model` 自 1.1.3 起仍保留早期通用配置 `qwen3-4b-instruct-2507`。用户升级/使用干净配置时看到默认模型是千问，明确要求改用 `hy-mt2-1.8b`。
- 取舍：
  | 方案 | 评估 | 结论 |
  | --- | --- | --- |
  | 保持默认 Qwen3-4B，仅在 README 提醒用户手动改 | 新用户/干净配置仍默认 Qwen，与所有实测优化不一致，需要手动配置才能复现低延迟 | 否决 |
  | 默认改为 `hy-mt2-1.8b` | 轻量专用翻译模型，1.8B 在 LM Studio 本机 CPU/GPU 延迟低；与 1.2.2–1.2.8 的实测、缓存与提示词调优一致；仍兼容任意 OpenAI 兼容模型 | **采用** |
  | 强制把已有 `state.json` 里的 Qwen 模型迁移掉 | 会静默覆盖用户显式保存的选择，不尊重用户配置 | 否决；仅缺省/空白时补新默认 |
- 兼容：缓存 key 仍包含模型名，用户切换回 Qwen 或使用 `hy-mt2-1.8b` 时缓存自然隔离；提示词、`max_tokens=140`、`enable_thinking:false` 对其他兼容模型仍然有效。旧 `state.json` 未保存 `model` 字段或为空白时由 `sanitizeSubtitleConfig` 补 `hy-mt2-1.8b`；已保存自定义模型名保持不变。

### 6.6 Hy-MT3 via LM Studio、官方调用参数与字幕体验增强（1.2.10）

- 背景：用户已在 LM Studio 加载 `hy-mt3-1.8b`，要求本轮直接切到该模型并与调研改进一起落地；同时明确“使用方不一定有显卡能跑”，且模型地址默认指向局域网 `192.168.0.3:1234/v1`，不要 `127.0.0.1`。1.2.9 的默认 `hy-mt2-1.8b` 与旧单轮双消息提示词保留为兜底选项。
- 模型与部署方案取舍：
  | 方案 | 评估 | 结论 |
  | --- | --- | --- |
  | LM Studio 共享服务 + 应用默认远程地址 | 服务端一次加载，低配/无显卡使用方只跑识别；应用仍兼容任意 OpenAI 接口（Ollama/vLLM/云端），可随时改地址和模型 | **采用**（默认 `http://192.168.0.3:1234/v1` + `hy-mt3-1.8b`） |
  | 应用内置 llama.cpp / GGUF 权重 | 离线可用，但安装包会显著增大（权重数百 MB–GB 级），且用户明确表示使用方不一定有显卡；打包/驱动/更新复杂度高 | 暂缓，不作为本轮依赖 |
  | 继续用 `hy-mt2-1.8b` | A/B 中首 token 与总耗时均慢于 Hy-MT3 官方参数方案，模型效果也弱于 MT3 | 保留为可选手动模型 |
  | 默认 Qwen3-4B | 参数更大、翻译专用性弱，旧默认已过时 | 不采用 |
- 提示词与采样参数 A/B（临时脚本 `%TEMP%\tv-1210-bench\prompt-bench.js`，10 条多语测试句，`stream=true`，LM Studio `192.168.0.3:1234/v1`，单轮样本）：
  | 模型 | 变体 | avgFirst (ms) | avgTotal (ms) | 结论 |
  | --- | --- | ---: | ---: | --- |
  | hy-mt3-1.8b | current（旧 system+context、temp0） | 107 | 227 | 基准 |
  | hy-mt3-1.8b | official_t0（单轮官方指令、temp0） | 93 | 215 | 更快 |
  | hy-mt3-1.8b | **official_params（官方指令+官方采样）** | **51** | **198** | **采用** |
  | hy-mt3-1.8b | official_ctx_params（再加上一句上下文） | 65 | 273 | 总耗时变慢，不用 |
  | hy-mt3-1.8b | official_ctx_embed（上下文+embedding 风格标签） | 122 | 417 | 明显变慢，不用 |
  | hy-mt2-1.8b | current | 235 | 370 | 旧模型对照 |
  | hy-mt2-1.8b | official_t0 | 184 | 423 | — |
  | hy-mt2-1.8b | official_params | 86 | 387 | 若用户手动选 hy-mt2 亦受益 |
  | hy-mt2-1.8b | official_ctx_params | 220 | 406 | — |
  | hy-mt2-1.8b | official_ctx_embed | 156 | 482 | — |
  - 最终采用 `official_params`：单轮中文指令（无 system prompt，不附带上一句）、`temperature 0.7 / top_p 0.6 / top_k 20 / repetition_penalty 1.05`、按长度动态 `max_tokens`、`enable_thinking:false`；术语表占位符 `⟦G1⟧/⟦G2⟧` 在 A/B 各变体均保留，实际走占位符专用指令分支。
  - 注意 LM Studio 流式首 chunk 有约 25–40ms 调度抖动，400ms 级样本也存在；上述为单轮样本，用于方向选型而非严格基准。为隔离旧提示词结果，`TRANSLATION_PROMPT_VERSION` 1→2，缓存 key 前缀 p1→p2；旧行保留、按 TTL/LRU 淘汰。
- 默认地址与旧配置迁移：
  - 新安装/缺省配置默认 `http://192.168.0.3:1234/v1`（按用户明确指定），不写死任何共享 API Key；用户可在设置里改为自己的接口。
  - 仅当旧 `state.json` 的 `baseUrl` 是旧默认回路地址（`127.0.0.1` / `localhost` / `[::1]` 且 `:1234/v1`）时初始化成新默认，避免旧默认拖住用户；用户其他自定义地址/端口/模型名一律保留。界面 Redis 占位符同步改为 `redis://host:6379/0`，避免出现 `127.0.0.1` 误导。
- 字幕体验增强（同轮落地，均不改动识别/翻译主链路）：
  | 功能 | 方案 | 取舍 |
  | --- | --- | --- |
  | 会话延迟指标 | 渲染层用 `performance.now()` 相对开始采集记录首原文/首译文到达时间；每秒刷新设置页；不改动主进程事件结构 | 比在主进程打点更贴近用户真实感知（含 IPC/渲染排队），但仅本会话有效，不持久化 |
  | 字幕历史导出 | 渲染层维护最多 2000 条会话历史（起止毫秒/原文/译文/语言/状态），停止后保留；`subtitle-export.js` 纯函数输出 CSV（带 BOM 供 Excel）/SRT（重叠裁到下一句前 1ms）/TXT；主进程弹系统保存对话框 | 采用独立纯函数模块便于单测；不自动落盘，保护隐私；新会话开始才清空 |
  | 独立悬浮字幕窗 | 透明无边框独立 `BrowserWindow`，`alwaysOnTop` + `showInactive` 不抢焦点、`skipTaskbar`、整卡可拖拽、位置尺寸持久化；约 30ms 节流推送最新 2 条；默认关闭 | 相比在视频画面上叠 HTML 蒙层，独立窗口能跨频道/跨页面保持置顶且不随 16:9 视频裁切；代价是窗口管理与多屏恢复逻辑，默认关闭避免打扰 |
- 明确未纳入：内置 llama.cpp/权重（用户要求先用 LM Studio）、FireRedVAD/神经 VAD（候选但未验证收益与运行时）、上一句上下文（A/B 更慢）、Linux/macOS 1.2.10 构建（仍按 Windows 分发字幕版，旧 1.2.0 多平台包保留）。

### 6.7 多平台打包与 GitHub 一键升级（1.2.11）

- **需求**：“增加多系统版本打包，github一键升级功能”。即每次发布不止 Windows，还要提供 Linux/macOS 包，并让桌面应用能从 GitHub Release 检查、下载、校验并一键升级。
- **分发形态现状与约束**：
  | 平台 | 现有 target / 资产 | 升级难点 |
  | --- | --- | --- |
  | Windows | `portable` 单文件 exe（约 427MB，模型 `extraResources` 随包） | 运行中的 exe 无法覆盖自己；portable 每次运行解压到临时目录，不能用“替换安装目录”思路，需下载新 exe 并在退出后启动 |
  | Linux | `AppImage` x64（约 375MB） | 运行中文件可被重命名/替换（inode 占用），但需知道当前 `APPIMAGE` 路径并保留可回滚备份；未通过 AppImage 运行时要回退直接启动下载包 |
  | macOS | 未签名 `zip` x64 / arm64（各约 350MB） | 无签名/公证，不能依赖 Sparkle；zip 内是 `.app`，需处理只读位置、AppTranslocation、`xattr` 隔离属性，失败要能恢复旧 `.app` |
- **升级方案调研对比**：
  | 方案 | 优点 | 不适用/代价 | 结论 |
  | --- | --- | --- | --- |
  | `electron-updater`（electron-builder 生态） | 成熟、支持差分/多 provider、自动检查 | 主要面向 NSIS/DMG/AppImage 等已安装形态；Windows portable 非标准安装器、macOS unsigned zip 自动更新受限；依赖发布元数据 `latest.yml` 与签名/公证，代码量虽少但不可控点更多 | 不采用（当前分发形态不匹配） |
  | 自行调用 GitHub API + 资产命名规则（本轮） | 纯 Node 可单测；Windows/Linux/macOS 统一检查/下载/SHA-256/平台替换；不要求签名或安装器；GitHub 公开仓库即可用 | 需自己维护状态机、资产命名、进度与平台 helper；无差分下载（每次约 350–430MB） | **采用** |
  | 只打开发布页让用户手动下载 | 零风险、实现最简 | 不满足“一键升级”，用户需手动选对平台与覆盖文件 | 作为不支持平台/失败回退入口保留 |
- **检查更新与资产选择**：
  - 首选 GitHub REST `releases/latest`（未认证限额 60 次/小时，足够桌面端启动一次/手动检查）；响应含 `tag_name`、`body`、`published_at`、`assets[].name/size/browser_download_url/digest`。
  - API 不可用（限流/网络）时回退 `releases.atom` 解析最新 tag，再按统一命名拼下载 URL；此时无 digest，下载后仍校验 HTTP 状态/字节数并限制只允许项目 releases 下载 URL（但无法做哈希完整性校验，UI 会标注来源；下次 API 可用时再校验）。
  - 资产名统一：`TV-Atlas-<version>-win-x64.exe`、`TV-Atlas-<version>-linux-x64.AppImage`、`TV-Atlas-<version>-mac-x64.zip`、`TV-Atlas-<version>-mac-arm64.zip`；`platformAssetTarget` 按 `process.platform/arch` 映射，`selectAsset` 先精确后同平台后缀兜底，找不到当前平台资产时给出错误并引导打开发布页。
- **下载与安全**：
  - 下载前校验 URL 必须为 `https://github.com/fuermos/tv-atlas-extended/releases/download/` 且无 userinfo；文件名只允许 basename、禁止 `..` 与路径分隔符。
  - 先写 `.part`，流式更新进度；完成后校验大小与 API `digest`（`sha256:<hex>`）一致，成功才原子重命名；不匹配则清理 `.part` 并报错；相同文件已存在且哈希匹配时直接复用（支持失败重试/二次安装）。
  - 不执行下载文件中的脚本；Windows 只 `Start-Process` 新 exe，Linux 只 `chmod +x` 并启动 AppImage，macOS 只解压 zip 替换 `.app`；所有 helper 异步 detached，日志写 `<userData>/updates/upgrade.log`。
- **平台安装策略**：
  - **Windows portable**：helper PowerShell `Wait-Process`/轮询当前 PID 退出后 `Start-Process` 新 exe；旧 exe 保留在 `updates/` 不删除（符合数据安全约定）。风险：旧版进程未退出或 helper 被杀则不会自动重启，用户可手动运行 `updates/` 中已校验的新 exe。
  - **Linux AppImage**：使用 `APPIMAGE` 环境变量定位当前文件；备份 `.bak-<version>-<timestamp>`、复制新版到同目录 `.new-$$` 再原子 `mv` 替换，失败自动恢复备份；成功后 `nohup` 启动。无 `APPIMAGE`（如解包运行）时直接启动下载包，不强行覆盖。
  - **macOS zip**：通过 `app.getPath('exe')` 向上找 `.app`；若父目录不可写、位于 `/Volumes` 或含 `AppTranslocation`，自动安装不安全，进入 `manual` 并用 `shell.showItemInFolder` 定位已下载 zip；可写时 `ditto -x -k` 解压到同级临时目录、找到 `.app`、旧包改名备份、`mv` 替换、清理隔离属性并 `open -n`，失败回滚备份。未签名包首次打开仍需用户右键打开/`xattr -cr` 放行。
- **多平台打包与 CI 方案对比**：
  | 方案 | 说明 | 取舍 |
  | --- | --- | --- |
  | 本机 Windows 仅构建 exe + 远端 Docker 交叉构建 Linux/macOS（本轮实际产出） | 复用已有构建脚本与镜像变量；`node:20-slim` 挂载项目，`npm install` + electron-builder 三个 target | 无 GitHub 网络/签名依赖，能立刻产出四平台包；容器 Node 20 缺 `node:sqlite`（1.2.4+ 测试用 Node 22 API），容器内不跑完整单测，只在本地 Node 22 跑 73/73；构建需人工触发 |
  | GitHub Actions 矩阵（`.github/workflows/build-release.yml`，本轮新增） | `workflow_dispatch` 三 job（windows-latest / ubuntu-latest / macos-latest）并行 `npm ci` → `model:fetch` → `npm test` → electron-builder → upload-artifact；可选 `release_tag` 输入用 `gh release upload --clobber` 上传到已有 Release | 可复现、有日志与产物归档、Node 22 能跑全量单测；首次运行需验证 `npm ci` 对可选平台依赖与模型下载网络；不自动在 tag push 时发布，避免和人工发布/Release API 竞争或重复覆盖资产 |
  - 不引入代码签名/公证：需要 Apple Developer 证书与 Windows 代码签名证书，成本高且当前项目以开源未签名分发为主；因此一键升级仅做 SHA-256 校验与 HTTPS 传输，用户需信任 GitHub Release 来源。
- **与字幕平台范围的关系**：1.2.11 构建并发布 1.2.10 已有的全部平台包（Windows/Linux/macOS），实时字幕引擎与音频回环采集仍仅 Windows 启用；Linux/macOS 包可正常使用地球仪/频道/播放，并具备与 Windows 相同的 GitHub 一键升级能力（窗口顶部下载按钮 + 托盘/菜单入口）。非 Windows 字幕需等待 PipeWire/PulseAudio 与 ScreenCaptureKit/BlackHole 方案，不在本轮范围。

### 6.8 历史默认翻译模型的版本化迁移（1.2.12）

- **问题**：1.2.10 已将 `DEFAULT_SUBTITLE_CONFIG.model` 切到 `hy-mt3-1.8b`，并迁移了旧默认 loopback 地址，但 1.2.9 及更早版本的默认模型（`hy-mt2-1.8b`、`qwen3-4b-instruct-2507`）如果已经写入用户的 `state.json`，会被 `sanitizeSubtitleConfig` 当作“用户已保存的模型”原样保留。因此从旧版本升级且复用旧配置的用户，设置弹窗和翻译请求仍停留在旧模型，看起来“默认配置还是旧的”；全新干净 profile 则正常显示 `hy-mt3-1.8b`。
- **方案对比**：
  | 方案 | 说明 | 优点 | 风险/代价 | 结论 |
  | --- | --- | --- | --- | --- |
  | 不迁移（1.2.10/1.2.11 现状） | 已保存模型一律保留，只在缺省/空值时补默认 | 绝不改动用户配置 | 旧配置用户升级后仍看到/使用旧默认模型，需求未解决；需用户手工修改或删配置 | 不采用 |
  | 每次启动强制把旧模型名改新默认 | `sanitizeSubtitleConfig` 见到 `hy-mt2-1.8b` / `qwen3-4b-instruct-2507` 就替换 | 实现最简单 | 用户主动选回 `hy-mt2-1.8b` 也会在每次启动被静默覆盖，违背“自定义保留”约定 | 不采用 |
  | **版本化一次性迁移 `defaultsVersion`** | 旧配置缺版本（或 `<2`）时仅把已知历史默认模型映射到新默认，写入 `defaultsVersion: 2`；之后手动选择保留 | 一次解决升级观感问题；不覆盖自定义模型；可扩展到后续默认变化 | 需要在 `state.json` 增加一个版本号字段；已知历史默认名单需随版本维护 | **采用** |
- **实现取舍**：
  - 只迁移明确的历史默认集合 `LEGACY_DEFAULT_MODELS = {hy-mt2-1.8b, qwen3-4b-instruct-2507}`（比较前 trim + 小写），不猜测其他模型名；用户自己填写的 Qwen 变体或其他模型保留。
  - 迁移放在 `main.js` 的 `loadState()`，在 `sanitizeSubtitleConfig` 之前调用；`sanitizeSubtitleConfig` 只负责校验和保留 `defaultsVersion`，避免与地址迁移等 sanitize 逻辑耦合。
  - `defaultsVersion` 随字幕配置一起保存在 `state.settings.subtitles`，不新增独立配置文件；`DEFAULT_SUBTITLE_CONFIG` 也带 `defaultsVersion: 2`，干净 profile 与旧配置迁移后格式一致。
  - 旧模缓存不需要清空：缓存 key 包含模型名，切到 `hy-mt3-1.8b` 后不会命中旧模型缓存，旧条目按 30 天 TTL/50MB LRU 自然淘汰，符合不擅自删除用户数据的原则。
  - 测试覆盖：默认配置与版本号、两个旧默认模型迁移（大小写/空白）、旧 loopback 地址迁移仍生效、自定义模型保留、`defaultsVersion:2` 后手动保存 `hy-mt2-1.8b` 保留、`sanitizeSubtitleConfig` 在显式 base 配置下保留已选模型。
- **后续维护约定**：如果未来再次变更默认翻译模型（例如升级到新的 Hy-MT 版本），应提升 `SUBTITLE_CONFIG_VERSION`（到 3），在迁移函数中为 `<3` 的旧配置追加“当前默认模型 → 新默认模型”的规则，而不是继续往 `LEGACY_DEFAULT_MODELS` 里无限追加；同时保持“迁移后的手动选择不再覆盖”。

## 7. 已知限制

- 部分解码对短前缀可能产生短暂误识别（例如首 1 秒显示“はい。”之类），随后被更长的部分结果覆盖；最终结果由句末解码保证。
- 完整分句模式（`previewMode=clause`）在无标点连续长句上不发送部分译文，只等句末或句长上限切句最终翻译；1.2.5 默认 `early` 模式会用一次 CJK 草稿预览缓解，但草稿是稳定前缀的临时译文，句末最终结果会覆盖修正（草稿与最终译文可能不一致，属预期）。1.2.8 起草稿只进内存 LRU，不落 SQLite/Redis。
- 1.2.5 草稿预览只对 CJK ≥4 单位的无标点前缀生效，每个 utterance 最多一次；英文等其他语言不早草稿，仍可能等待完整分句/句末；投机翻译仅在最终文本与候选规范化一致时复用，韩语/英文等最终文本常比最后部分假设多出词尾，会取消投机请求并走常规最终翻译，不影响正确性但增加 1–2 次并行请求。
- 翻译缓存（1.2.4 起，1.2.8 治理）：默认 SQLite 本地持久化，`translation-cache.sqlite` 含识别原文与译文，默认保留 30 天 / 最多 50,000 条 / 50MB；重启后仍可命中；可在设置里清空或切换“仅内存”；只缓存成功结果，不缓存失败/取消请求；同一句在不同上下文共用译文；Redis 模式首次连接失败会先等待最多约 800ms 连接超时/180ms 命令超时，之后 30 秒内直接走本地回退，不反复阻塞翻译。1.2.8 起 v3 key 带 NFKC 与术语表哈希，草稿与 <4 字碎片不落盘；无术语表时兼容读透 v2 旧行并迁移，旧行保留到 TTL/LRU 自然淘汰；配置术语表后旧 v2 行不会被复用（避免绕过术语保护）。跨歌/跨节目仍只能命中完全相同的规范化句子，实时字幕长句天然低复用，不要预期高命中率。
- 早期收句需静音 ≥256ms（1.2.5；1.2.3 为 224ms）**且**文本为强完整句（1.2.8）；说话人极短气口不会触发提前收句。SenseVoice 在 280ms 停顿后若判断未完成，最长再等 900ms（不确定 600ms）或 Smart Turn≥0.5，因此真正未说完的长句会比 1.2.7 多等最多约 0.6–0.9s 来换完整句；到 3400ms 时若仍显示续接型 incomplete 可延至 5200ms，其他情况 3400ms 收句。
- Smart Turn v3.2 int8 只作为端点信号，不参与识别/翻译；模型加载失败、推理超时（220ms 预算）或并发占用时自动回退文本规则。8s 音频窗口在旧音频前端补零，若超过 8s 的长话只看到最后 8s；阈值为经验值，个别语气/噪声场景可能误判。非 Windows 1.2.8 未构建，1.2.0 多平台包不含 Smart Turn 资源与字幕引擎。
- 英文部分/最终译文的语义可能滞后于最新原文，最终译文会覆盖；慢速翻译服务下最终结果延迟取决于最终请求耗时，但不再被已取消的旧部分流阻塞。
- 3.4 秒为 SenseVoice 软上限（1.2.8）：仅当文本判定为续接型未完成时可延至 5.2 秒，其余情况仍在中间切分（保留 160ms 重叠并记录 `reason=maxlen`）；对连续长句可能牺牲少量跨句上下文。
- 同进程双原生库冲突的约束意味着每个引擎约多占一个子进程内存；空闲时 Whisper 子进程常驻约数百 MB 内存（模型 q8）。
- 所有推理在本机 CPU 进行；4 线程下部分解码与翻译请求并发时可能争用 CPU，可后续增加部分解码节流/优先级。
- 短语包（1.2.6 起，1.2.7 扩充到 825 条）：内置包以高频套话为主，正式新闻/解说长句仍走 LLM；命中率高度依赖 ASR 稳定性（同一句不同轮次可能识别出不同形式，只有折叠重复音/近似阈值内才命中）。用户自定义包放 `<用户数据目录>/dictionary/*.jsonl`，文件名含 `glossary` 视为术语表；上限 20,000 条/文件，单条源文 ≤160 字符；清空翻译缓存不会删除短语包。
- 1.2.10 默认翻译接口为局域网 `http://192.168.0.3:1234/v1`、模型 `hy-mt3-1.8b`，应用不内置模型/llama.cpp；不在同一局域网或该服务未启动时，需在字幕设置改接口地址或模型，否则翻译会失败并保留原文。
- 1.2.10 将提示词版本升到 p2：旧 p1 翻译缓存不会被命中（旧行不主动删除，按 30 天 TTL/50MB LRU 淘汰）；升级后首次播放会为句子重新请求翻译，随后 cold→warm 缓存验证正常（4 请求/2 条磁盘命中/0 写入）。
- 1.2.10 单轮翻译指令不携带上一句上下文：A/B 中上下文方案延迟更高且无质量增益；跨句代词/省略句一致性可能略弱于带上下文方案，如未来出现明确质量问题可做可选实验开关而不默认启用。
- 1.2.10 独立悬浮字幕窗为系统置顶窗口，个别独占全屏播放器/其他始终置顶窗口可能遮住它；应用内探针与普通桌面截图验证采用离线渲染/状态断言（未用整屏截图），真实硬件/多显示器场景仍建议用户实际试用。
- 1.2.10 仅构建并验证 Windows x64 便携包，Linux/macOS 仍为 1.2.0 多平台包（不含字幕管线）；历史 1.2.0–1.2.9 本地构建目录与 GitHub Release 均保留。
- 1.2.11 一键升级边界：当前 GitHub Release 未启用代码签名/公证，升级校验为 HTTPS + GitHub API SHA-256 digest + 大小校验（Atom 回退无 digest，仅 HTTPS/大小校验）；无差分下载，每次升级约 350–430MB。Windows 升级依赖 PowerShell helper 在当前进程退出后启动新 exe；Linux 自动替换依赖 `APPIMAGE` 环境变量；macOS 自动替换要求安装位置可写且不在 AppTranslocation/只读卷，否则回退手动安装。GitHub API 未认证限额约 60 次/小时，超出时使用 atom 回退或稍后重试。
- 1.2.11 Linux/macOS 包仍不启用实时字幕（仅 Windows 有系统回环采集与字幕引擎）；非 Windows 的字幕支持仍待后续跨平台音频采集方案。
- 1.2.12 默认模型迁移只对缺少 `defaultsVersion: 2` 的旧配置执行一次，且只映射已知历史默认值 `hy-mt2-1.8b` / `qwen3-4b-instruct-2507`；自定义模型名、以及迁移后在设置里手动选回的 `hy-mt2-1.8b` 会保留。迁移到 `hy-mt3-1.8b` 后首次翻译会重新请求并写入新模型 key 的缓存（旧模型缓存不复用，但不删除）。Linux/macOS 设置弹窗不提供字幕配置入口（实时字幕仅 Windows）。
## 8. 1.3.0 调研、双源整合与可定制外观（2026-12-23）

### 8.1 GitHub 同类项目调研（实际检索结果）
- **IPTV/播放器**：`4gray/iptvnator`（约 8162 stars，TypeScript，2026-12-23 更新）— 跨平台 IPTV 播放器，支持 M3U/M3U8、Xtream Codes、Live TV 分组/搜索/收藏、电影剧集、外部 MPV/VLC/IINA 播放、自托管 PWA 与键盘操作；参考其内容源管理、分组与播放器体验。其他：`m3ue/m3u-editor`（922 stars，自托管 M3U/EPG 管理）、`ahXN00/OwnTV`（991 stars，Android TV IPTV）、`infinitel8p/Extreme-InfiniTV`（232 stars，跨平台 IPTV）。
- **电台播放器**：`sreyassanker/nostuwavzz`（2 stars，TypeScript，2026-08-22）— 基于 radio-browser.info，3D globe + 离线优先本地目录 + SQLite/IndexedDB 全文检索 + favicon 缓存 + 自动重连/缓冲/睡眠定时 + 跨平台 Tauri；最值得借鉴的是“目录本地缓存 + 检索 + 台标缓存 + 断线恢复”。`akhildec24/www-radio`（0 stars，JavaScript）— Radio Browser + 3D globe + 国家/语言/标签/码率筛选 + 无坐标国家估算，验证我们 globe + 国家估算的接入方式。目录与 API：`segler-alex/radiobrowser-api-rust`（236 stars）、`ivandotv/radio-browser-api`（118 stars）确认 Radio Browser 免费开放目录与镜像可切换。
- **字幕/翻译**：`ryviuszero/Fast-Sub`（9 stars，本地优先字幕生成/翻译桌面端）、`Zaious/ownvoice-meet`（167 stars，实时字幕）、`msmahdinejad/avorythm`（102 stars，实时翻译/字幕/配音）、`MuuCake/LiveCaptions-Translator-Buddy`（88 stars）。
- **结论**：我们的实时字幕链路已领先多数同类；优先把“电视 + 收音机双源”整合进同一地球仪/播放器/字幕体系；后续按路线补“本地全文检索缓存、台标磁盘缓存、睡眠定时/自动重连、自定义 M3U/EPG 导入”。

### 8.2 收音机数据源与缓存：为什么选 Radio Browser
- Radio Browser 免费开放、无需 API Key、支持 `search`/`countrycode`/`random`/`has_geo_info` 与镜像列表；对轻量开源桌面应用比自建目录/Xtream 账户更合适。
- 方案对比：
  - **只走单一镜像**：简单但单点故障；采用 `de1 → at1 → nl1 → fi1 → all` 顺序回退 + 记住可用镜像；
  - **只靠网络实时查询**：每次切换/搜索延迟高；采用 24h 文件缓存（world 500、重点国家）+ 10 分钟搜索内存缓存 + 失败回退旧缓存；
  - **全量同步所有电台**：目录巨大且首次启动慢；采用热门 500 带坐标 + 国家/搜索按需加载，渲染层本地预览与远程合并。
- 统一数据模型：Radio Browser 行规范成与 Famelack 相同的 station 字段并加 `kind:'radio'`，因此收藏/最近/搜索/地球仪/字幕播放器全部复用；用独立 `radioFavorites/radioRecent/radioWorld` 缓存与 `S.libraries` 隔离，避免两源串数据。

### 8.3 播放列表流中继：M3U/PLS 解析 vs HLS
- 收音机目录中大量 `url_resolved` 指向 `.m3u/.m3u8/.pls` 或返回 `mpegurl`/`scpls` 类型；浏览器/Electron `<video>` 不能直接播放 M3U/PLS。
- 方案对比：
  - **直接丢给 Hls.js**：只对 HLS 有效，M3U/PLS 仍失败；
  - **在渲染层拉取解析**：会受 CORS、混合内容影响；
  - **复用本地 `/stream` 中继并在主进程解析**：`handleStream` 区分 HLS（重写播放列表）与普通 M3U/PLS（`extractFirstPlaylistUrl` 取首个流后 302 到 `/stream?url=...`），同时保留公共地址校验（SSRF 防护）与 16MB 限制；收音机与 HLS 电视共用中继，行为可单测可回退。
- 取舍：解析器只取首个合法流、不递归无限跳转；相对 URL 用 `new URL(url, baseUrl)` 规范化，支持 PLS `FileN=` 与 M3U 注释；无法识别为播放列表的响应原样回传或 502。

### 8.4 字幕 / 翻译双开关的架构取舍
- 目标：翻译模型在局域网共享（可能无显卡/计费/占用），用户可能只想看原文或临时关翻译；必须彻底停止翻译请求，而不是只隐藏 UI。
- 方案对比：
  - **只在渲染层隐藏译文**：实现简单但仍在请求模型/占缓存，违背“关闭翻译”的本意；
  - **主进程引擎级门控 + 渲染层展示适配**（采用）：`translateEnabled` 进入字幕配置与状态持久化；引擎在所有翻译入口（草稿预览、句末投机、最终翻译）提前返回，关闭时中止在途请求并让当前句回退原文；渲染层只显示原文主字幕，纯音乐仍只显示“音乐”，悬浮窗同步去重；
  - **把字幕按钮拆成模式选择菜单**：多操作步骤；采用并排两个按钮（「字幕」与「翻译」）直接切换，保存偏好。

### 8.5 外观主题与自定义配色的取舍
- 方案对比：
  - **仅保留深/浅两套 + 系统主题**：不满足“做几个主题 + 整体颜色可调”；
  - **引入 CSS-in-JS/设计系统**：对现有原生 DOM/CSS 应用过重；
  - **CSS 变量预设 + 内联自定义变量覆盖 + Canvas 调色板同步**（采用）：每套主题只定义一组 `--bg/--fg/--accent/--map-*` 变量；`body[data-theme]` 与 `body.light/dark` 负责预设切换；自定义强调色/背景色以内联 CSS 变量覆盖，并根据背景亮度自动选择深/浅文字与地图配色；`applyPalette()` 同步地球仪渲染。
- 兼容与数据：`appearance` 存入 `state.json` 顶层（默认 `{preset:'', accent:'', background:''}`），旧配置自动补默认；`preset:''` 跟随旧主进程明暗主题，显式主题或自定义背景优先；颜色只接受 `#rrggbb`，防止注入异常样式。

## 9. 1.3.1 讨论：字幕布局、缓存语义与音频→字幕选型（2026-12-23）

### 9.1 收音机 PiP 字幕位置
- 方案对比：① 缩小台名/隐藏台标并让字幕叠在舞台中央——会遮挡关键电台信息且随主题/长台名不稳定；② 字幕移到底部独立字幕带（采用）——舞台区底部 padding 留白 124px（expanded 170px），字幕覆盖层贴底渐变、只显示当前行、最多 2 行截断，chip 仅保留错误态；③ 单独开悬浮窗——多一步操作，不适合默认。
- 结果：源码与 Windows 1.3.1 便携包探针均 `overlapPx=0`，台名/舞台信息与底部字幕带分离，视觉见 `release-1.3.1/verify/win-1.3.1-portable-radio.png`。

### 9.2 “预加载缓存”与字幕/翻译缓存语义
- 先前启动预加载的是 ASR/Smart Turn 模型、825 条短语包/术语表、电台目录缓存；翻译结果 SQLite 缓存为惰性打开，内存 LRU 启动为空，首次 lookup 才读 SQLite。
- 实际顺序：partial/final 均为 **短语包 → 内存 LRU → Redis → SQLite → LLM**；但 `startSpeculativeTranslation()` 漏了 KV 缓存查询（直接走 LLM），这是“缓存感觉没用上”的真实代码缺口之一。1.3.1 已补：投机路径先 `lookupTranslationCache()`，命中不发请求；启动 `warm()` 把最近 512 条 SQLite 热行预载入内存。草稿 `memoryOnly` 不读 SQLite；ASR 原文不缓存（缓存 key 依赖识别原文，识别本身无法跳过）。
- 命中率限制：实时电台/直播长句每次内容唯一，精确缓存命中天然低；重复播放/回放/固定套话（短语包）才高。ASR 词形轻微差异（如 partial 41 字 vs final 41 字但一词不同）会让投机 miss，但最终仍可命中最终句缓存。语义向量/近邻缓存暂不默认启用，避免近义不同句误译。

### 9.3 音频→字幕更优方案调研（未实施）
- 当前：Windows 回环采集 → 16k PCM → 能量 VAD → SenseVoiceSmall int8 累计前缀重复解码 + LocalAgreement → Smart Turn v3.2 int8 端点 → 短语包/缓存/LLM 翻译。
- 候选：
  - **Qwen3-ASR-0.6B/1.7B**（Apache 2.0，30 语言+22 中文方言，流式/离线统一，官方报告 0.6B GPU TTFT 约 92ms；可经 sherpa-onnx 在 CPU 跑但模型约 1GB，CPU 实时性待实测）：可作为可选高精度模式，需共享 GPU/更强 CPU。
  - **sherpa-onnx 原生流式 Zipformer/Paraformer**（中英 int8 模型小、真正增量解码）：作为实时草稿稳定前缀，SenseVoice 仍负责多语言/音乐事件与最终定稿（“流式草稿 + SenseVoice 定稿”混合）。
  - **CPU 调度优化**（低成本）：partial 解码队列丢弃过期请求、按端点 deadline 调度、复用 PCM/carry、提高 Smart Turn 预算命中率。
- 建议：默认保留 SenseVoice（CPU 友好/包体小/多语言+音乐）；若优先低延迟，下一步先做“流式 Zipformer 草稿 + SenseVoice 定稿”可开关模式，并将 Qwen3-ASR 作为可选高精度后端；不在默认包里直接换成 1GB 模型。


## 10. 1.5.0 技术选型记录（2026-12-25）

- **台标代理用 Node 原生 `http/https` 而非 `fetch`**：`fetch`（undici）无法直接为每次请求注入固定 DNS 解析结果；使用 `http.request`/`https.request` 的 `lookup` 回调可把已校验的地址列表固定给 TCP 连接，同时保留原 URL 的 Host/SNI，避免“校验一次、连接时重新解析”的 DNS rebinding 窗口。重定向手动逐跳处理，每跳都重新执行 URL 语法与公网地址校验。
- **缓存策略**：磁盘缓存 7 天 TTL，抓取失败可回退旧缓存（stale-while-error）；缓存文件由内容校验后的 MIME 推断，响应附 `nosniff` 与 `sandbox` CSP。不自动删除用户目录中的旧缓存文件（遵守不擅自删除数据约定）。
- **图片格式边界**：跟随上游只接受有界位图，但补充 WebP/GIF 覆盖真实电台图标；明确拒绝 SVG（可含脚本/外部引用）与 APNG（多帧放大风险）。尺寸上限 1024×1024 与上游一致，不引入图像转码依赖。
- **外置 ASR 测试**：沿用 `/v1/audio/transcriptions` multipart 上传路径，发送 0.5 秒低音量 440Hz 合成音（16k 单声道 WAV），不依赖麦克风或本地模型；12 秒超时；测试结果只回传耗时、模型、文本与错误字符串，不落盘。
- **平台条件打包**：electron-builder 支持 `win.extraResources` 平台级配置；将三大模型从顶层 `extraResources` 下沉到 `win`，避免在 Linux/macOS 产物中打入约 300MB 无用模型。先前 1.4.1 的 lockfile 损坏（版本号误替换导致 `@electron/osx-sign`/`once` 版本与 resolved 不一致）通过 `npm install --package-lock-only` 重新生成修复。
- **未采用**：Qwen3-ASR 本机 GPU 方案（DirectML ONNX 路线需额外转换与算子回退，且与翻译共享 GPU/显存；用户已改选外置 ASR 并保留 Windows 内置 SenseVoice/Whisper）；WebAudio 跨平台字幕留待后续架构迭代。
