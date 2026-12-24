# HANDOFF — TV Atlas Extended 维护交接

最后更新：2026-12-24（1.4.1 四平台发布：Windows/Linux/macOS 包均已构建并发布 GitHub Release v1.4.1）

### 当前版本：1.4.1
- 功能：外置 ASR（OpenAI 兼容 `/v1/audio/transcriptions`，默认 `Qwen3-ASR-0.6B`）；字幕显示方式 `内置字幕` / `悬浮字幕窗` 二选一；悬浮窗右上角 × 可关闭并切回内置；内置/悬浮最左检测语言徽标；设置按钮在主窗口顶栏；1.3.1–1.3.5 的收音机字幕 dock、国家信息、两行放大字幕、翻译缓存预载均已包含。
- 产物：`release-1.4.1/` 下四平台包：`TV-Atlas-1.4.1-win-x64.exe`（427,078,217，SHA-256 `6F76ED6E…63943E7`）、`TV-Atlas-1.4.1-linux-x64.AppImage`（375,413,276，`94DFB4B6…7CE964`）、`TV-Atlas-1.4.1-mac-x64.zip`（363,298,193，`09B9B07B…550028`）、`TV-Atlas-1.4.1-mac-arm64.zip`（359,147,357，`D1A2F9C4…07E290`）。
- 验证：Node 单测 81 pass / 0 fail；Linux AppImage headless 探针 version=1.4.1、Radio 500、主题/升级入口正常；macOS 两 zip `unzip -tq` 无错误、Info.plist=1.4.1。
- 未做：外置 ASR 测试连接按钮与 partial 流式；Linux/macOS 启用字幕；`vendor-src/` 测试遗留未清理。
