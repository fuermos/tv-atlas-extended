# HANDOFF — TV Atlas Extended 维护交接

最后更新：2026-12-18（v1.2.0 发布后请以最新提交为准）

## 1. 项目与仓库

- 项目目录：`D:\code\omarchy\tv-atlas-win`（Electron 桌面端 + 共享 Web 宿主，上游 `dincercelik/omarchy-tv-atlas`，MIT）。
- 公开发布：<https://github.com/fuermos/tv-atlas-extended>（镜像：内网 Gitea，地址与凭据不写入公开文档）。
- 发布标签：`v1.1.3`（历史多平台）、`v1.2.0`（当前 Windows 低延迟字幕）。
- 版本策略：旧版本产物与 1.1.3 四个平台包保留在 `dist/`、`release-dist/` 与 GitHub 旧 Release，**不要删除或覆盖**；新版本使用新文件名与新输出目录。

## 2. 当前版本（1.2.0）做了什么

- `subtitle.js` 重构为双引擎字幕引擎：
  - `auto`（默认）/ `realtime` / `accurate` 模式；SenseVoice 实时前缀 + LocalAgreement + 句末最终解码；Whisper 整句回退。
  - 翻译改为 SSE 流式（`stream:true`、`temperature:0`、`max_tokens:140`），支持取消/最终优先、中文/粤语直通、上一句上下文。
  - 两个 ASR 引擎通过 `child_process.fork`（`serialization:'advanced'`）启动独立子进程，解决 `sherpa-onnx-win-x64` 与 `onnxruntime-node` 的 `onnxruntime.dll` 同进程冲突（报错 `The operating system cannot run %1`）。
  - IPC 事件新增 `subtitle-translation`；`subtitle-original`/`subtitle-result` 带行 `id`。
- `subtitle-sensevoice-worker.js` 新增；`subtitle-whisper-worker.js` 改为兼容子进程（保留 `worker_threads` 兼容便于单测）。
- `preload.js`、`renderer/index.html`、`renderer/styles.css`、`renderer/app.js`：滚动字幕带（最近 3 条、最新高亮、流式译文原位更新）、识别模式/粤语设置、调试状态增加 `lines`。
- `package.json`：版本 1.2.0；新增 `subtitle-sensevoice-worker.js` 到 files/asarUnpack；`sensevoice/models/sense-voice` 与 `whisper/models` 加入 extraResources；`npm run model:fetch` 同时下载两个模型。
- `tools/fetch-sensevoice-model.js`、`licenses/FunASR-MODEL_LICENSE.txt`、`THIRD_PARTY_NOTICES.md`、README、`docs/wiki/`、本文件。

## 3. 关键设计决定（踩坑记录）

1. **不能让两个原生 ASR 库在同一进程加载**：worker_threads 不隔离 DLL；必须 fork 子进程。主进程 `subtitle.js` 的 `spawnSlot` 是唯一启动点，退出/异常自动重启最多 3 次。
2. **为什么不用“预播放缓存”**：YouTube iframe 与系统回环只能采当前音频，无法预读；延迟优化靠 SenseVoice 前缀解码 + LocalAgreement + 流式翻译（详见 `docs/wiki/02-technology-options.md`）。
3. **中文直通**：SenseVoice 已返回中文原文时直接作为大字译文，不调用翻译接口；部分文本满足 `isMostlyChinese` 时实时更新大字显示。
4. **LocalAgreement 边界**：ASCII 文本若公共前缀末尾字母后仍有字母/数字/连字符，退回到上一个空格，避免送半词。
5. **模型许可**：SenseVoice 代码 MIT，但权重为 FunASR Model Open Source License Agreement v1.1（须注明来源并保留模型名）；`licenses/` 与模型目录 `MODEL_LICENSE.txt` 随包附带。
6. **构建输出**：1.2.0 输出目录为 `release-1.2.0/`（已加入 `.gitignore`），避免覆盖 `dist/` 和 `release-dist/` 里带有用户原配置的 1.1.3 产物。

## 4. 本地开发/构建/测试

```powershell
cd D:\code\omarchy\tv-atlas-win
npm install
npm run model:fetch        # 下载 Whisper base + SenseVoice int8 到本地（Git 忽略）
npm start                  # 开发模式
npm run dist               # 默认输出 dist\TV-Atlas-1.2.0-win-x64.exe
```

本次发布实际构建命令（输出到独立目录，保留旧产物）：

```powershell
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/'
npx electron-builder --win portable --x64 --config.directories.output=release-1.2.0
```

### 启动探针

```powershell
$env:TV_ATLAS_DEBUG='1'
$env:TV_ATLAS_SCREENSHOT="$env:TEMP\tv_probe.png"
$env:TV_ATLAS_SCREENSHOT_DELAY='3000'
$env:TV_ATLAS_EXEC="$env:TEMP\probe_exec.js"   # 可用 window.tvAtlas.subtitleState() / subtitleGetConfig() / appVersion()
$env:TV_ATLAS_QUIT_AFTER_SHOT='1'
& '.\release-1.2.0\win-unpacked\TV Atlas.exe' --user-data-dir="$env:TEMP\tv_profile"
```

注意：探针 API 是 `window.tvAtlas`（不是 `window.TA`）；使用临时 `--user-data-dir` 可避免读取/修改本机个人 `state.json`。

### 字幕引擎集成测试

测试桩位于本机临时目录（未入库），方法见 `docs/wiki/04-testing-and-release.md`：本地 Node HTTP mock SSE 翻译服务 + 真实 `test_wavs_zh/en.wav` 实时切片送入 `createSubtitleEngine().pushAudio()`。已验证：

- 中文 5.6s：首个部分原文约 1.25s，中文直通 0 次翻译请求，最终结果在句末后约 0.6s 返回。
- 英文 7.15s：部分原文约 1.7s，SSE 流式翻译逐段上屏，最终结果与 mock 一致。
- Whisper 准确模式与双引擎并发加载均通过。
- 打包版 `win-unpacked` 干净配置探针：两引擎 ready（约 1.9s / 2.2s），IPC 注入中文语音产生 23 个事件（含 2 个最终结果）。
- 单文件便携 exe（`release-1.2.0\TV-Atlas-1.2.0-win-x64.exe`，418,616,220 bytes，SHA-256 `FA194E439D1A5C0CFEC3B29B91898CD95AFFA7A5AA74554AB92D8012DD362B37`）干净配置探针：exit=0，SenseVoice/Whisper 均 ready（约 2.8s / 2.0s），默认配置干净，UI/桥接元素齐全。

## 5. 已知限制与下一步

- 部分解码短前缀可能短暂误识别，最终结果会修正；长句 3.4s 切分（160ms 重叠）。
- 实时字幕仅 Windows；Linux/macOS 仍为 1.1.3 包。若后续要做跨平台字幕，需分别处理音频采集（PipeWire/PulseAudio monitor、ScreenCaptureKit/BlackHole）与子进程打包。
- 可继续优化方向：部分解码节流、原生流式模型对比、本地 llama.cpp 翻译选项、HLS 预延迟缓存、字幕导出。
- 发布大文件上传经验：GitHub 直传在高带宽下可能被重置，使用 `curl --limit-rate 8M -H "Expect:" --http1.1 -4` 可成功；token 从仓库外本机文件读取，禁止入库/写入文档。

## 6. 安全与数据注意事项

- 不得把个人 API Key、内部接口地址、内网 Gitea 凭据、`state.json`、带个人配置的旧 exe 提交或上传；发布包必须来自干净源码 + 干净配置探针。
- 不删除/覆盖旧产物与用户数据；删除前必须先列清单并获用户确认。
- 日志 `%APPDATA%\TV Atlas\subtitle.log` 可能包含识别文本，反馈问题前注意脱敏。
- 发布前检查：`git status --short` 不含 `whisper/models/`、`sensevoice/models/`、`dist/`、`release-*`、`state.json`、token 文件。