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

### 4.5 暂缓的方案

| 方案 | 暂缓原因 |
| --- | --- |
| 流式 Zipformer / Paraformer 原生流式模型 | 可进一步降低首字延迟，但多语言（尤其日/韩）覆盖不如 SenseVoiceSmall；当前 SenseVoice 前缀解码实测已足够低延迟，先保持单模型简单性 |
| NLLB / 本地 llama.cpp 翻译（LiveTranslate 路线） | 当前用户使用 OpenAI 兼容的 Qwen4 / LM Studio，流式 LLM 质量更好；本地翻译可未来作为免 API 选项 |
| HLS 延迟播放预缓存 | 只对自有 HLS 播放器有效；YouTube iframe 与系统回环不可预读，留待未来可选功能 |
| Windows 11 LiveCaptions 集成 | 构建机 Windows 10 不可用；跨版本兼容性差 |
| 桌面端 Linux/macOS 字幕 | 采集与模型分发需另做，当前实时字幕仍仅 Windows |
| 更早的 2800ms 切句上限 | 1.2.5 实测会截断长句丢上下文导致译文变差、重译请求飙升，已否决 |
| 语言感知的停止词/标点预测或原生流式模型 | 可进一步降低句末等待，但需额外模型或训练数据；1.2.5 先用草稿预览 + 投机翻译，后续可评估流式 Zipformer/Paraformer |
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

## 6. 已知限制

- 部分解码对短前缀可能产生短暂误识别（例如首 1 秒显示“はい。”之类），随后被更长的部分结果覆盖；最终结果由句末解码保证。
- 完整分句模式（`previewMode=clause`）在无标点连续长句上不发送部分译文，只等句末或 3.4s 切句最终翻译；1.2.5 默认 `early` 模式会用一次 CJK 草稿预览缓解，但草稿是稳定前缀的临时译文，句末最终结果会覆盖修正（草稿与最终译文可能不一致，属预期）。
- 1.2.5 草稿预览只对 CJK ≥4 单位的无标点前缀生效，每个 utterance 最多一次；英文等其他语言不早草稿，仍可能等待完整分句/句末；投机翻译仅在最终文本与候选规范化一致时复用，韩语/英文等最终文本常比最后部分假设多出词尾，会取消投机请求并走常规最终翻译，不影响正确性但增加 1–2 次并行请求。
- 翻译缓存（1.2.4）：默认 SQLite 本地持久化，`translation-cache.sqlite` 含识别原文与译文，默认保留 30 天 / 最多 50,000 条 / 50MB；重启后仍可命中；可在设置里清空或切换“仅内存”；只缓存成功结果，不缓存失败/取消请求；同一句在不同上下文共用译文；Redis 模式首次连接失败会先等待最多约 800ms 连接超时/180ms 命令超时，之后 30 秒内直接走本地回退，不反复阻塞翻译。
- 早期收句需静音 ≥256ms（1.2.5；1.2.3 为 224ms），说话人极短气口不会触发提前收句；超过该值的自然停顿可能被当作句末（与 280ms 静音收句一致）。
- 英文部分/最终译文的语义可能滞后于最新原文，最终译文会覆盖；慢速翻译服务下最终结果延迟取决于最终请求耗时，但不再被已取消的旧部分流阻塞。
- 3.4 秒句长上限会在长句中间切分（保留 160ms 重叠）；对连续长句可能牺牲少量跨句上下文。
- 同进程双原生库冲突的约束意味着每个引擎约多占一个子进程内存；空闲时 Whisper 子进程常驻约数百 MB 内存（模型 q8）。
- 所有推理在本机 CPU 进行；4 线程下部分解码与翻译请求并发时可能争用 CPU，可后续增加部分解码节流/优先级。
- 短语包（1.2.6 起，1.2.7 扩充到 825 条）：内置包以高频套话为主，正式新闻/解说长句仍走 LLM；命中率高度依赖 ASR 稳定性（同一句不同轮次可能识别出不同形式，只有折叠重复音/近似阈值内才命中）。用户自定义包放 `<用户数据目录>/dictionary/*.jsonl`，文件名含 `glossary` 视为术语表；上限 20,000 条/文件，单条源文 ≤160 字符；清空翻译缓存不会删除短语包。