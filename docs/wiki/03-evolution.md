# 03 · 演进路线与版本历史

## 阶段一：Web 复刻与 Docker 部署（1.0.x）

- 目标：复刻 `https://plugins.omarchy.org/plugin.html?id=dincercelik.tv-atlas` 的地球仪 + 全球电视频道体验，部署到自有 Docker 环境，并支持单文件多平台版本。
- 产出：共享核心 `server/core.js`（Famelack 频道抓取/缓存、HLS 中继、SSRF 防护）、Web 渲染层、`Dockerfile` + `docker-compose.yml`（`node:20-slim`，端口 7094，数据卷 `./data:/data`）。
- 兼容：HLS 中继兼容 VPN/代理的 fake-IP DNS（`198.18.0.0/15`）。

## 阶段二：Electron 多平台桌面端（1.0–1.1.2）

- 目标：Windows / Linux / macOS 单文件或压缩包交付，保留 Web 版。
- 能力：无边框窗口、系统托盘、全局媒体键、深浅色主题、窗口状态记忆、YouTube 应用内登录窗口与「在浏览器打开」、YouTube Error 153 修复（补齐 Referer/Chrome UA/client hints，监听 iframe 导航）。
- 打包：electron-builder，Windows portable exe、Linux AppImage、macOS x64/arm64 zip。

## 阶段三：1.1.3 — Windows 实时中文字幕（Whisper 整句）

- 目标：给 Windows 桌面版增加实时简体中文字幕，使用 OpenAI 兼容接口翻译。
- 方案：
  - 渲染层 `getDisplayMedia` 采集系统回环音频 → 16 kHz Int16 PCM → IPC。
  - 主进程能量 VAD（600ms 静音收句、5.2s 上限）→ Whisper base ONNX q8（`@huggingface/transformers`）整句识别，auto 语言时额外检测语言 → 非流式翻译 → 单句双语叠加。
  - Whisper worker 随应用启动/停止；设置弹窗配置接口地址、模型、API Key、源语言、是否双语；`Ctrl+Shift+C` 开关。
- 局限：端到端延迟约 2–8 秒；单句覆盖，没有上下文滚动。
- 发布：GitHub `v1.1.3`，含 Windows x64、Linux x64、macOS x64、macOS arm64 四个附件（内网 Gitea 镜像仓库已于 2026-12-18 删除释放空间）。

## 阶段四：1.2.0 — 低延迟实时字幕

- 动因：用户反馈字幕延迟明显，并提出“预播放缓存字幕”的想法；调研后判断 YouTube iframe/系统回环无法预读未来音频，需从识别与翻译链路本身降延迟。
- 实施：
  1. 引入 `sherpa-onnx-node@2.0.4` + SenseVoiceSmall int8（中/英/日/韩/粤，CPU）。
  2. 实时 VAD 切句：340ms 静音、3.4s 上限、160ms 重叠；前缀部分解码 + LocalAgreement 稳定前缀。
  3. 翻译切换为 SSE 流式输出，支持取消/最新前缀优先/句末最终翻译；中文/粤语直通。
  4. 滚动字幕带（最近 3 条，最新高亮，译文流式原位更新）。
  5. Whisper 保留为准确/多语言回退；双引擎改为独立子进程，解决 Windows 下两个 `onnxruntime.dll` 冲突。
  6. 设置弹窗新增识别模式选择与粤语语言选项。
  7. 文档体系：README、THIRD_PARTY_NOTICES、`licenses/`、`docs/wiki/`、`HANDOFF.md`。
- 发布范围：Windows x64 便携单文件 + Linux x64 AppImage + macOS x64 / arm64 zip（四平台 1.2.0）；实时字幕仍仅 Windows，Linux/macOS 为不启用字幕的完整桌面端，包内仍附带模型资源以便后续复用。

## 阶段五：1.2.1 — 纯音乐识别

- 动因：用户试用 1.2.0 后提出“纯音乐时字幕提示是音乐就行，不用翻译”；此前能量 VAD 会把持续音乐当作语音送入 ASR，模型对器乐常幻觉出 `The.` / `我.` / `。` 等短文本并触发翻译。
- 调研与取舍：
  - 实测 SenseVoiceSmall 返回 `event` 字段；纯器乐片段（合成音乐与 SoundHelix 真实器乐）稳定为 `<|BGM|>` + 极短/噪声文本。
  - 但“人声 + 背景音乐”同样返回 `<|BGM|>`，因此不能仅凭 BGM 事件判定纯音乐；最终规则为 `BGM + 空/噪声/极短碎片`，完整句子继续走正常识别与翻译。
  - 未新增 Silero VAD/音乐分类模型，避免增加包体与子进程复杂度；用现有 SenseVoice 事件完成分类，Whisper 准确档通过同一 SenseVoice 子进程辅助判断。
- 实施：
  1. SenseVoice worker 透传 `event` 字段。
  2. `subtitle.js` 增加 `isMusicResult` 判定、连续两次部分命中后的“音乐”预览、最终“音乐”结果（不调用翻译、不更新上下文），带 BGM 人声仍正常翻译。
  3. 渲染层 `music` 行状态：连续音乐复用同一条字幕行；音乐预览若被真实语音覆盖则自动清理。
  4. 新增 5 条分类单元测试与真实模型/Whisper 集成验证；构建 Windows 1.2.1 便携包到独立目录 `release-1.2.1/`，保留 1.2.0 全部产物。

## 阶段六：1.2.2 — hy-mt2 翻译调度优化（当前本地测试构建）

- 动因：用户实际使用本机 LM Studio + `hy-mt2-1.8b`，反馈“翻译部分改善不明显”。实测模型正常请求很快（首字 20–66ms、整句 90–130ms），但 LM Studio 偶发 700–900ms 首字/流尾停顿；7.15s 英文样例触发约 10 次翻译请求，半句直译连续覆盖，听感像频繁变化但质量不稳定。
- 调研与取舍：
  - 对比当前/精简/口语化/Hy-MT2 模板提示词，速度与质量无明显差异，部分模板更生硬 → 本轮不改提示词、不换模型。
  - Qwen4 思考模式会耗尽 `max_tokens` 产生空译文，但当前用户并非 Qwen4；请求体加 `chat_template_kwargs:{enable_thinking:false}` 对 hy-mt2 无副作用（reasoning=0）且兼容思考模型，已保留。
  - 主要问题在调度：触发过密、单请求被卡顿阻塞、流式结束重复事件、最终句重复翻译、噪声残影。
- 实施：
  1. 部分翻译门控：英文首次 ≥2 词（或 ≥8 字符），CJK 首次 ≥4 单位；后续稳定前缀新增 ≥2 英文/数字词或 ≥3 CJK 单位才重译；单个长单词增量也不触发（实测多一次半句请求）。
  2. 流式卡顿 supersede：旧部分请求已出过译文且新前缀达标（旧请求 ≥120ms）时中止旧流并发起最新前缀；controller 身份校验防止旧 `.finally`/`.then` 影响新请求。
  3. 句末复用：`normalizeComparableSource` + `canReusePartialTranslation`，规范化一致且 `partialDone` 时复用部分译文；真实短句因稳定前缀常停在句尾前几词，复用命中少，主要作为边界优化。
  4. 事件去重：`lastEmittedTranslation` 消除 onDelta 与 Promise 完成重复发送。
  5. 噪声 discard：`subtitle-result {discard:true, final:false}`，渲染层按 id 移除噪声/失败临时行。
  6. 失败源记录 `partialFailedSource`，避免同一稳定前缀失败后反复请求。
  7. 单测新增 8 条（总 13/13）；真实 hy-mt2 英文 e2e 请求数 10→7，日文 5 次；注入 1000ms 卡顿验证 supersede；音乐集成 7 项回归通过；Windows 1.2.2 便携包干净探针通过，旧产物保留。
- 产物：`release-1.2.2/TV-Atlas-1.2.2-win-x64.exe`，本地测试构建，源码已推送 GitHub `main`（未发 Release）；细节见 [releases/v1.2.2.md](releases/v1.2.2.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 后续路线

| 优先级 | 方向 | 说明 |
| --- | --- | --- |
| 中 | 字幕延迟进一步优化 | 可调研原生流式 Zipformer/Paraformer 或部分解码并行化；按日志实测优化 VAD 与节流参数；探索稳定前缀滞后时的尾部复用策略 |
| 中 | 更强模型可选档 | 调研 Rumble-2-Flash / FireRedASR2-CTC 作为句末修正或准确档（需先确认 sherpa-onnx-node 绑定支持）；翻译可试 Hy-MT2-7B 或“只翻译完整分句”以质量优先 |
| 中 | 本地翻译模型选项 | 支持 llama.cpp / LM Studio 本地小模型，免外部翻译接口（参考 LiveTranslate）；1.2.2 已针对本机 LM Studio + hy-mt2 优化调度 |
| 中 | 发布与多平台 | 1.2.1 / 1.2.2 源码已推送 GitHub `main`，验收后决定是否创建 Release 上传本地测试包，按需补齐 Linux/macOS 构建 |
| 中 | 多平台字幕 | Linux（PipeWire/PulseAudio monitor）与 macOS（ScreenCaptureKit/BlackHole）音频采集与模型分发 |
| 低 | HLS 预播放缓存 | 仅针对自有 HLS 播放器的可选延迟 1–2s 预翻译模式 |
| 低 | 字幕导出 / 双语切换 | SRT 导出、仅中文/仅原文模式、字号/位置可调 |

> Linux/macOS 1.2.0 构建已在 2026-12-18 完成（Docker `node:20-slim` 交叉构建，产物见 [releases/v1.2.0.md](releases/v1.2.0.md)）。1.2.1（纯音乐识别）与 1.2.2（hy-mt2 翻译调度）均为 Windows x64 本地测试构建，见 [releases/v1.2.1.md](releases/v1.2.1.md)、[releases/v1.2.2.md](releases/v1.2.2.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 版本兼容与数据

- 1.1.3 及更早的产物保留在本机 `dist/`、`release-dist/`，未经用户确认不删除、不覆盖；发布新版本只用新文件名。
- 配置文件中的旧字幕配置会被 `sanitizeSubtitleConfig` 自动补齐 `engine: 'auto'`，无需手动迁移。
- 两个模型均不提交 Git；构建前运行 `npm run model:fetch`。