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

## 4. 实时字幕方案与关键参数（1.2.0 → 1.2.3）

### 4.1 双引擎

| 模式 | 何时使用 | 引擎 | VAD |
| --- | --- | --- | --- |
| `auto`（默认） | 中/英/日/韩/粤且引擎正常 | SenseVoice int8 | 实时参数（1.2.3）：预卷 4 帧、静音 280ms、最长 3.4s、部分解码 420ms/280ms、提前收句需静音 ≥224ms |
| `auto` 回退 | 其他语言，或 SenseVoice 加载失败 | Whisper base ONNX q8 | 准确参数：预卷 7 帧、静音 600ms、最长 5.2s |
| `realtime` | 强制低延迟 | SenseVoice（失败时回退 Whisper） | 实时参数 |
| `accurate` | 强制整句准确 | Whisper（失败时回退 SenseVoice） | 准确参数 |

### 4.2 LocalAgreement 稳定前缀

- 部分解码结果先清洗（去首尾空白、限制 300 字、噪声过滤）。
- 相邻两次假设 `prev` 与 `curr` 取最长公共前缀；纯 ASCII 且当前字符仍在同一单词内时退回到上一个空格，避免把半个英文单词送翻译。
- `committedText` 只增不减（最终句末由整句解码覆盖修正）；1.2.3 修复 SenseVoice 自动句末标点导致的假句号滞留：新 agreement 等于 `committedText` 去掉末尾句末标点时，将 `committedText` 收缩到新 agreement。
- **提前收句（1.2.3）**：部分结果到达时若当前静音 ≥224ms 且稳定前缀/当前 partial 以句末标点结束，立即发起最终解码；实测 64ms 无静音门槛会把英文一句误切为三段，因此保留 224ms 门槛。
- 中文/粤语部分文本直接作为大字译文显示；英文等其他语言把完整分句/稳定前缀发送到流式翻译。

### 4.3 流式翻译与调度

- `POST {baseUrl}/chat/completions`，`stream:true`、`temperature:0`、`max_tokens:140`、`chat_template_kwargs:{enable_thinking:false}`。
- 增量解析 SSE `data:` 行；支持服务端返回整段 JSON 的降级路径；节流约 60ms 推送 `subtitle-translation`，避免高频重绘。
- **完整分句（1.2.3）**：部分翻译只发送稳定前缀中已闭合的分句（逗号/分号/冒号/句内句末标点）；位于整段末尾的句末标点（SenseVoice 自动补的句号）不作为分句边界；无标点长句 ≥12 英文/数字词或 ≥24 CJK 单位才兜底整段预览；短半句不送译，等待句末最终翻译。
- **门控与 supersede（1.2.2）**：英文首发 ≥2 词（或 ≥8 字符），CJK 首发 ≥4 单位；后续增量 ≥2 英文/数字词或 ≥3 CJK 单位才重译；旧部分请求已有可见译文且启动 ≥120ms、新前缀达标时 abort 旧流并发最新前缀，旧回调做 controller 身份校验；同一失败前缀记录 `partialFailedSource` 防止重试风暴。
- **句末与复用（1.2.2/1.2.3）**：句末最终解码取消在途部分请求，先中文直通、最终缓存、规范化文本复用 `canReusePartialTranslation`，再发最终整句翻译；保留上一句 `{source, translation}` 作为上下文（不进缓存 key），新会话/配置变更时清空上下文。
- **翻译结果 LRU 缓存（1.2.3）**：引擎内 512 条 LRU，key=`baseUrl|model|归一化原文`（忽略大小写/标点/空白）；部分/最终成功译文写入，命中直接复用（0 上游请求、立即回填流式事件）；不缓存失败/取消，不随 `resetSession` 清空，按 baseUrl/model 自然隔离。
- 中文直通：字符占比满足 `cjk >= 2 && kana == 0 && cjk >= latin` 且语言为 zh/yue/未知时，不调用翻译接口。

### 4.4 翻译 KV 缓存调研与取舍（1.2.3）

需求：“增加翻译 KV 缓存，同样内容不二次翻译，是否可行”——结论：**可行，但需区分服务端 KV cache 与应用层结果缓存**。

| 方案 | 原理 | 可控性 | 本项目取舍 |
| --- | --- | --- | --- |
| LLM 服务端 KV cache（llama.cpp / LM Studio） | 复用相同前缀 token 的注意力 KV，减少 prefill 计算 | OpenAI 兼容接口无直接开关/清空字段；由服务端按 prompt 前缀自动管理 | 系统提示词与上下文格式保持固定前缀，便于服务端命中；不承诺具体加速幅度 |
| 应用层翻译结果 LRU（已实现） | 按 `baseUrl+model+归一化原文` 缓存完整译文 | 完全可控，命中直接 0 请求 | **采用**：512 条、进程内、跨采集会话；忽略大小写/标点/空白，满足台词重复/回看/循环场景 |
| 磁盘持久化翻译缓存 | 跨重启复用译文 | 可控，但字幕原文落盘有隐私与失效管理成本 | 暂缓；如后续需要可作为可选项，默认关闭 |

- 取舍：缓存 key 不带上一句上下文，换取重复内容最高命中率；`temperature=0` 下同一句译文基本稳定，代价是不同上下文中的代词/语气可能有细微差异。
- 不能混淆：应用层结果缓存消除的是“完全相同的整句/分句再次请求”，不等同于减少单次长 prompt 的 KV 计算；两者互补。

### 4.5 暂缓的方案

| 方案 | 暂缓原因 |
| --- | --- |
| 流式 Zipformer / Paraformer 原生流式模型 | 可进一步降低首字延迟，但多语言（尤其日/韩）覆盖不如 SenseVoiceSmall；当前 SenseVoice 前缀解码实测已足够低延迟，先保持单模型简单性 |
| NLLB / 本地 llama.cpp 翻译（LiveTranslate 路线） | 当前用户使用 OpenAI 兼容的 Qwen4 / LM Studio，流式 LLM 质量更好；本地翻译可未来作为免 API 选项 |
| HLS 延迟播放预缓存 | 只对自有 HLS 播放器有效；YouTube iframe 与系统回环不可预读，留待未来可选功能 |
| Windows 11 LiveCaptions 集成 | 构建机 Windows 10 不可用；跨版本兼容性差 |
| 桌面端 Linux/macOS 字幕 | 采集与模型分发需另做，当前实时字幕仍仅 Windows |

## 5. 已知限制

- 部分解码对短前缀可能产生短暂误识别（例如首 1 秒显示“はい。”之类），随后被更长的部分结果覆盖；最终结果由句末解码保证。
- 完整分句模式在无标点连续长句上不发送部分译文，只等句末或 3.4s 切句最终翻译；这是为减少半句错译的主动取舍，短句用户感知的预览译文会少于 1.2.2。
- 翻译缓存仅进程内 LRU（512 条），重启应用清空；只缓存成功结果，不缓存失败/取消请求；同一句在不同上下文共用译文。
- 早期收句需静音 ≥224ms，说话人极短气口（<224ms）不会触发提前收句；超过该值的自然停顿可能被当作句末（与 280ms 静音收句一致）。
- 英文部分/最终译文的语义可能滞后于最新原文，最终译文会覆盖；慢速翻译服务下最终结果延迟取决于最终请求耗时，但不再被已取消的旧部分流阻塞。
- 3.4 秒句长上限会在长句中间切分（保留 160ms 重叠）；对连续长句可能牺牲少量跨句上下文。
- 同进程双原生库冲突的约束意味着每个引擎约多占一个子进程内存；空闲时 Whisper 子进程常驻约数百 MB 内存（模型 q8）。
- 所有推理在本机 CPU 进行；4 线程下部分解码与翻译请求并发时可能争用 CPU，可后续增加部分解码节流/优先级。