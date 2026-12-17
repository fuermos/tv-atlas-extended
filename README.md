# TV Atlas Extended（非官方增强版）

基于 [dincercelik/omarchy-tv-atlas](https://github.com/dincercelik/omarchy-tv-atlas)（MIT）的非官方移植与扩展：保留原版可旋转地球仪、全球电视频道信号点、搜索、收藏、最近观看和随机选台体验，并扩展为 **多平台桌面端 + Docker Web 版 + Windows 实时简体中文字幕**。

> 本项目与原作者 Dincer Celik、Radio Atlas 作者 Akshar Patel 以及 Famelack 均无关联，不代表其官方发布或背书。

## 功能特性

- **多平台桌面端**：同一套 Electron 代码支持 Windows、Linux、macOS 构建；无边框窗口、系统托盘、全局媒体键、深浅色主题与窗口状态记忆。
- **Docker Web 版**：`node:20-slim` 镜像，一条 `docker compose up -d --build` 即可在浏览器访问；与桌面端共享频道抓取/缓存核心 `server/core.js`。
- **实时简体中文字幕（1.1.3，Windows 桌面版）**
  - 播放小窗标题栏新增「字幕」按钮与字幕设置（⚙），快捷键 `Ctrl+Shift+C` 开关。
  - 随包提供 Whisper base（ONNX q8）模型；应用启动时在 Electron 主进程的 worker 线程中加载一次，退出时随应用终止，无需 Python 或单独启动 Whisper 服务。
  - 通过 Windows 系统回环音频采集当前播放的声音，能量 VAD 自动切句后本地识别，再调用 OpenAI 兼容接口翻译为简体中文。
  - 原文 + 译文双语叠加在视频下方；停止播放或切换频道自动关闭音频采集。
  - 设置弹窗可配置接口地址、模型名、API Key、源语言、是否显示原文，并可测试接口连接。
  - 默认接口指向本机 LM Studio：`http://127.0.0.1:1234/v1`，默认模型 `qwen3-4b-instruct-2507`，API Key 留空。兼容 Qwen4、LM Studio、Ollama、OpenAI 等 OpenAI 格式服务。
  - 音频仅在本地识别，只有识别出的文字会发送到你配置的翻译接口，不上传音频。
- **播放体验修复**
  - YouTube Error 153 修复：为 YouTube / Google 请求补齐 Referer、Chrome UA 与 client hints，并监听 iframe 导航，避免慢速网络下误判加载失败。
  - YouTube 登录：桌面端提供应用内 Google 登录窗口，以及「在浏览器打开」按钮（复用系统浏览器登录状态）。
  - HLS 直播流走 Electron 主进程本地回环中继并做 SSRF 防护，兼容 VPN / 代理的 fake-IP DNS（`198.18.0.0/15`）。
- **数据源**：频道数据来自公开的 [Famelack TV Dataset](https://github.com/famelack/famelack-data)，默认按多个镜像依次尝试并本地缓存 24 小时；本仓库不打包任何直播流内容。

## 实时字幕快速配置

1. 安装并启动 [LM Studio](https://lmstudio.ai/)，搜索并下载非思考模型 `lmstudio-community/Qwen3-4B-Instruct-2507-GGUF` 的 `Q4_K_M` 版本。
2. 加载模型时把 GPU Offload 拉满，Context Length 设为 4096 或 8192。
3. 在 LM Studio 的 Developer / 本地服务页点击 **Start Server**，默认监听 `1234` 端口。
4. 打开 TV Atlas，播放任意频道后点击标题栏「字幕」（或按 `Ctrl+Shift+C`）。
5. 打开字幕设置（⚙）：
   - 接口地址：`http://127.0.0.1:1234/v1`
   - 模型名：填 LM Studio 加载的模型标识（可访问 `http://127.0.0.1:1234/v1/models` 查看 `id`）
   - API Key：服务未开启鉴权则留空
   - 点击「测试翻译接口连接」，成功后保存
6. 字幕识别日志位于 Windows 用户数据目录的 `subtitle.log`（默认 `%APPDATA%\TV Atlas\subtitle.log`）。

也可以使用局域网或远端的 Qwen4 / 其他 OpenAI 兼容服务：在设置中改接口地址和模型名即可。翻译失败时字幕会保留原文并显示错误提示，不影响视频播放。

## 从源码构建

### 依赖准备

```bash
npm install
npm run model:fetch   # 下载 Whisper base ONNX 模型到 whisper/models/（不随 Git 仓库提交）
```

国内网络可设置 npm / Electron 镜像：

```powershell
$env:npm_config_registry='https://registry.npmmirror.com'
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/'
npm install
```

`npm run model:fetch` 会依次尝试 `HF_ENDPOINT`（可选）、`https://hf-mirror.com`、`https://huggingface.co`，已存在的文件会跳过，`-- --force` 可强制重新下载。

### Windows 桌面版

```powershell
npm run dist
# 生成 dist\TV-Atlas-1.1.3-win-x64.exe（便携单文件）
```

构建配置会把 `subtitle-whisper-worker.js` 与 `node_modules` 解包到 `resources/app.asar.unpacked`，并把 `whisper/models` 放入 `resources/whisper/models`。`dist/`、`test-shots/` 与 `whisper/models/` 均不提交到仓库。

### Linux / macOS 桌面版

```bash
npm run dist:linux   # 生成 AppImage
npm run dist:mac     # 生成 macOS zip（需在 macOS 或带 Docker 的 Linux 环境交叉构建）
```

当前实时字幕仅在 Windows 启用（依赖 Windows 系统回环音频采集）；Linux / macOS 桌面端与 Web 版不显示字幕按钮。

1.1.3 发布包（均未签名）：

- `TV-Atlas-1.1.3-win-x64.exe`：Windows 10/11 x64 便携单文件（含实时字幕与 Whisper 模型）。
- `TV-Atlas-1.1.3-linux-x64.AppImage`：Linux x64，下载后执行 `chmod +x` 再运行。
- `TV-Atlas-1.1.3-mac-x64.zip` / `TV-Atlas-1.1.3-mac-arm64.zip`：macOS Intel / Apple Silicon，解压后拖入「应用程序」；首次打开如被 Gatekeeper 拦截，可执行 `xattr -cr "/Applications/TV Atlas.app"` 或右键选择「打开」。

### Web 版（Docker Compose）

```bash
docker compose up -d --build
# 浏览器访问 http://localhost:7094
```

- 容器名 `tv-atlas`，端口 `7094`，数据卷 `./data:/data`（频道目录缓存）。
- 可选环境变量 `FAMELACK_DATA_ROOT` 覆盖数据镜像顺序（逗号分隔）。
- Web 版仅提供地球仪、频道浏览与播放，不包含桌面端的 YouTube 登录窗口和实时字幕。

## 项目结构

```text
main.js                       Electron 主进程：窗口、托盘、YouTube 登录、本地流中继、字幕 IPC
preload.js                    预加载脚本：window.tvAtlas / window.TA 桥接 API
login-preload.js              YouTube 登录窗口的隐私/UA 伪装脚本
subtitle.js                   字幕引擎：配置校验、VAD、Whisper worker 调度、OpenAI 兼容翻译
subtitle-whisper-worker.js    worker_threads Whisper 推理：本地 ONNX 模型加载、语言检测、转写
renderer/
  index.html / styles.css     主界面与字幕叠层、字幕设置弹窗
  app.js                      地球仪交互、频道列表、播放控制、字幕采集与 UI 逻辑
  globe.js / model.js         地球仪绘制与频道数据模型
  web-bridge.js               Web 版与桌面端统一桥接层
  icons.js / vendor/hls.*     图标与 HLS 播放库
  assets/                     地图数据、国家搜索索引及其 NOTICE
server/
  core.js                     共享数据核心：Famelack 抓取/缓存/归一化、HLS 中继、SSRF 防护
  server.js                   Web 版 HTTP 宿主
tools/
  fetch-whisper-model.js      下载 Whisper ONNX 模型文件
  make-icon.js                生成应用图标
whisper/models/               本地模型目录（Git 忽略，由 npm run model:fetch 获取）
Dockerfile / docker-compose.yml
LICENSE                       本项目 MIT 许可证（保留上游版权声明）
LICENSE-upstream-MIT.txt      上游原始 MIT 许可证全文
THIRD_PARTY_NOTICES.md        第三方组件与数据来源说明
```

## 实现说明

- 字幕音频管线：渲染层通过 `navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })` 获取系统回环音频（Electron 主进程 `setDisplayMediaRequestHandler` 返回 Windows `loopback` 音频源），丢弃视频轨后用 `AudioContext({ sampleRate: 16000 })` 转成 16 kHz 单声道 Int16 PCM，经 IPC 发往主进程。
- 主进程按 32ms 帧做能量 VAD：预卷 7 帧、静音 600ms 收句、单句最长 5.2 秒；队列最多保留 3 句，旧句自动丢弃，避免延迟累积。
- Whisper worker 使用 `@huggingface/transformers@3.4.2` + `onnxruntime-node@1.20.1`，模型固定为 `onnx-community/whisper-base` q8，不访问网络；自动语言检测通过 encoder + decoder 首次解码的语言 token 实现。
- 翻译请求带上一句中英对照作为上下文，系统提示词要求只输出简体中文译文；超时 15 秒，失败时保留原文并展示错误原因。
- 该实现已在 Windows 10 x64 实机验证：开发模式、`win-unpacked` 与单文件便携 exe 均能自动加载 Whisper（约 1.7–4.4 秒）；本地测试音频经系统回环采集后，VAD 自动切句、Whisper 识别、OpenAI 兼容接口翻译并叠加双语字幕；停止播放后采集状态归零、字幕叠加层隐藏。
- 其余多平台/Web 功能沿用并保留 1.1.0–1.1.2 的验证结论与构建产物；1.1.3 已同时构建 Windows x64、Linux x64 与 macOS x64 / arm64 发布包，实时字幕仅在 Windows 启用。

## 开源协议与致谢

- 本项目采用 **MIT License**，完整文本见 [`LICENSE`](LICENSE)。
- 上游 [omarchy-tv-atlas](https://github.com/dincercelik/omarchy-tv-atlas)（Copyright (c) 2026 Dincer Celik）与 [omarchy-radio-atlas](https://github.com/AksharP5/omarchy-radio-atlas)（Copyright (c) 2026 Akshar Patel）均为 MIT 许可；上游原始许可全文保留在 [`LICENSE-upstream-MIT.txt`](LICENSE-upstream-MIT.txt)。
- 频道数据来自 Famelack（MIT），但**不覆盖**其指向的第三方直播流；地图数据来自 Natural Earth（公共领域）；国家搜索名称来源见 `renderer/assets/NOTICE.md`。
- 运行时与打包组件（Electron、@huggingface/transformers、ONNX Runtime、sharp、hls.js、Whisper base ONNX 模型等）的许可与数据说明详见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。
- 本项目为非官方扩展版；`TV Atlas` 名称仅用于说明来源与兼容性，不代表原作者官方发布。