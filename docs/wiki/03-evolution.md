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
- 发布：GitHub / 内网 Gitea `v1.1.3`，含 Windows x64、Linux x64、macOS x64、macOS arm64 四个附件。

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

## 阶段五：1.2.1 — 纯音乐识别（当前）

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

## 后续路线

| 优先级 | 方向 | 说明 |
| --- | --- | --- |
| 中 | 字幕延迟进一步优化 | 可调研原生流式 Zipformer/Paraformer 或部分解码并行化；按日志实测优化 VAD 与节流参数 |
| 中 | 更强模型可选档 | 调研 Rumble-2-Flash / FireRedASR2-CTC 作为句末修正或准确档（需先确认 sherpa-onnx-node 绑定支持）；翻译可试 Hy-MT2-1.8B |
| 中 | 本地翻译模型选项 | 支持 llama.cpp / LM Studio 本地小模型，免外部翻译接口（参考 LiveTranslate） |
| 中 | 多平台字幕 | Linux（PipeWire/PulseAudio monitor）与 macOS（ScreenCaptureKit/BlackHole）音频采集与模型分发 |
| 低 | HLS 预播放缓存 | 仅针对自有 HLS 播放器的可选延迟 1–2s 预翻译模式 |
| 低 | 字幕导出 / 双语切换 | SRT 导出、仅中文/仅原文模式、字号/位置可调 |

> Linux/macOS 1.2.0 构建已在 2026-12-18 完成（Docker `node:20-slim` 交叉构建，产物见 [releases/v1.2.0.md](releases/v1.2.0.md)）。1.2.1 为 Windows x64 本地测试构建，见 [releases/v1.2.1.md](releases/v1.2.1.md)。

## 版本兼容与数据

- 1.1.3 及更早的产物保留在本机 `dist/`、`release-dist/`，未经用户确认不删除、不覆盖；发布新版本只用新文件名。
- 配置文件中的旧字幕配置会被 `sanitizeSubtitleConfig` 自动补齐 `engine: 'auto'`，无需手动迁移。
- 两个模型均不提交 Git；构建前运行 `npm run model:fetch`。