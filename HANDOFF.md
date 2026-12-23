# HANDOFF — TV Atlas Extended 维护交接

最后更新：2026-12-23（1.3.0：整合 Radio Browser 收音机模式与 TV/Radio 切换、M3U/PLS 流解析；字幕与翻译拆成两个独立开关；新增 6 套主题与自定义强调色/背景色；同步四平台包与 GitHub Release v1.3.0）

## 0. 每轮迭代约定（必须执行）

- 每轮改动**先更新本文件**（记录本轮目标、范围、状态），再改代码/测试。
- 每轮结束必须同步更新：`HANDOFF.md`、`README.md`、`docs/wiki/` 对应架构/演进/测试文档、新增 `docs/wiki/releases/v<版本>.md`，并在 `docs/wiki/05-iteration-log.md` 追加一条本轮迭代记录（目标、改动、测试、产物、遗留）。
- 旧版本产物与旧 Release 不覆盖、不删除；新版本使用新的 `release-x.y.z/` 目录与新的 artifactName。
- 文档与提交中不得出现个人 API Key、Gitea 凭据或带个人配置的 `state.json`；局域网翻译默认地址仅按用户明确要求记录（1.2.10 起为 `192.168.0.3:1234/v1`）。

### 本轮迭代：1.3.0（收音机整合 + 字幕/翻译双开关 + 多主题自定义配色）— 开发/验证完成，四平台构建发布收尾

- 需求（2026-12-23 用户多轮原话）：
  - “github搜索，看看我们还有什么可以改进更新的地方，然后整体软件由什么改进建议，不要完全只用原版了，我们要开始改进了，另外收音机直接整合进来，可以切换，收音机也可以加上字幕和翻译”；
  - “字幕和翻译做做成两个开关”；“做几个主题”；“整体外观颜色要可以调整”。
- 目标：TV Atlas Extended 从“原版电视移植 + 字幕增强”转为自有双源产品：TV/Radio 一体化 + 收音机字幕复用 + 多主题/自定义配色 + 可控字幕翻译链路。
- GitHub 同类项目调研（实际检索，非编造，详见 wiki 02 第 8 节）：
  - `4gray/iptvnator`（约 8162 stars）：跨平台 IPTV 播放器；M3U/M3U8、Xtream Codes、Live TV 分组/搜索/收藏、外部 MPV/VLC/IINA、自托管 PWA、键盘操作 → 参考内容源管理与播放器体验。
  - `sreyassanker/nostuwavzz`（2 stars）：radio-browser.info 开源电台播放器；离线优先本地目录、SQLite 全文检索、favicon 缓存、自动重连/缓冲/睡眠定时、Tauri → 最有参考价值的是“目录缓存 + 检索 + favorite/favicon 缓存 + 断线恢复”。
  - `akhildec24/www-radio`（0 stars）：Radio Browser + 3D globe + 国家/语言/标签/码率筛选；验证 globe + 国家估算思路。
  - `segler-alex/radiobrowser-api-rust`（236 stars）、`ivandotv/radio-browser-api`（118 stars）：Radio Browser 公共目录与镜像切换。
  - 字幕候选：`ryviuszero/Fast-Sub`（9 stars，本地优先字幕生成/翻译）、`Zaious/ownvoice-meet`（167 stars）、`msmahdinejad/avorythm`（102 stars）、`MuuCake/LiveCaptions-Translator-Buddy`（88 stars）。
  - IPTV/EPG：`m3ue/m3u-editor`（922 stars）、`ahXN00/OwnTV`（991 stars Android TV）、`infinitel8p/Extreme-InfiniTV`（232 stars）。
  - 后续整体改进建议（尚未全部实施，写入 wiki 03 路线）：EPG/自定义 M3U 播放列表导入、本地电台目录全文检索缓存、睡眠定时/自动重连/缓冲状态、台标 favicon 本地缓存、多源统一播放列表与分组、字幕实时预览速度优化、Linux/macOS 音频采集（PipeWire/ScreenCaptureKit）。
- 本轮落地改动：
  1. **收音机模式（`server/core.js`, `main.js`, `renderer/*`）**：
     - `server/core.js` 版本 `1.3.0`；接入 Radio Browser 镜像（`de1`/`at1`/`nl1`/`fi1`/`all` 顺序回退，12s 超时，`RADIO_BROWSER_MIRRORS` 环境变量/`radioMirrors` 参数可覆盖），24 小时文件缓存 `cache/radio/world.json` 与 `cache/radio/countries/XX.json`，搜索 10 分钟内存缓存；新增 `radio-world`（500 带地理坐标热门台）、`radio-more`、`radio-country {code}`、`radio-search {query}`（国家名转国家查询；否则 name+tag 合并去重最多 240）、`radio-random {exclusions}`；`normalizeRadioRows` 规范 `kind:'radio'`、favicon、codec/bitrate/tags、经纬度（过滤越界/0,0）等字段，非法 uuid/URL 过滤去重。
     - `handleStream` 支持普通 M3U/PLS 播放列表（非 HLS）：识别扩展名/Content-Type → `extractFirstPlaylistUrl` 提取首个流（支持相对 URL、PLS `FileN=`）→ 302 到 `/stream?url=...`；HLS 继续 rewritePlaylist；保留 SSRF/公共地址校验。
     - `main.js` / `web-bridge.js` 状态增加 `contentMode`（`tv`/`radio`）、`radioFavorites`、`radioRecent`、`lastRadioStation`；`sanitizeStation` 增加 `kind`；`cachePath` 支持 `radio-world` / `radio-country-XX`；`external:open` 允许无 userinfo 的 http/https 链接（用于电台主页）。
     - 渲染层新增顶部 TV/Radio 切换器、Radio 标签/搜索/国家/随机/收藏/最近、按源隔离的 `S.libraries`、异步模式切换竞态保护（`fetchSequence`/`activeFetch`/`pendingFetch` + 模式校验，避免 TV 首屏响应污染 Radio）；PiP 收音机播放舞台（台标加载失败回退 FM、名称/国家/编码/码率/标签、动态光晕、5 条均衡器动画、LIVE RADIO）；收音机流统一走本地 `/stream` 代理以支持 M3U/PLS 解析；收音机收藏/最近/上次电台独立持久化；CSP `img-src` 允许 http/https 台标（图片加 `referrerpolicy="no-referrer"`）。
     - 字幕复用：Windows 系统回环采集正在播放的收音机声音，收音机模式可直接开启实时字幕/翻译（与电视共用管线）。
  2. **字幕 / 翻译双开关（`subtitle.js`, `main.js`, `preload.js`, `renderer/app.js`, `renderer/index.html`）**：
     - 配置新增 `translateEnabled`（默认 `true`，旧配置缺省保持开启）与 `isTranslationEnabled()`；PiP 标题栏新增独立「翻译」按钮（“翻译 开”/“翻译”），与「字幕」按钮分开；开关状态通过新 IPC `subtitle:set-translation-enabled` 持久化到 `state.settings.subtitles.translateEnabled`。
     - 关闭翻译时：识别继续运行并显示识别原文（作为主字幕大字），不显示“翻译中…/翻译失败”，不调用短语包/字典/缓存/翻译模型；`finalizeUtteranceTextAsync`、`maybeStartPartialTranslation`、`startSpeculativeTranslation` 均提前返回；`abortPendingTranslations()` 中止在途翻译并让当前句回退为原文；`getStatus()` 返回 `translationEnabled`；悬浮字幕窗在关闭翻译时用原文去重显示。
     - 开启翻译时恢复原有短语包 → 缓存 → 流式 LLM 管线；同一按钮实时切换并立即生效。
  3. **多主题与自定义配色（`renderer/app.js`, `styles.css`, `index.html`, `renderer/icons.js`, `main.js`, `web-bridge.js`）**：
     - 顶部新增调色板按钮与「外观主题与配色」弹窗；6 套主题预设：午夜（默认）、海洋、极光、森林、琥珀、晨光（浅色）；支持独立自定义「强调色」与「背景色」（自动按亮度切换深/浅文字与地图配色，派生地图背景/球体/陆地/网格/提示框等变量），可分别“跟随主题”或恢复默认。
     - 外观配置保存在 `state.appearance = { preset, accent, background }`（main.js `sanitizeAppearance` + `state:set` + loadState；web-bridge 兼容）；实时同步 `globe.setPalette` 与 Canvas 提示框；设置写入 150ms 防抖；`setTheme` 保留主进程明暗主题事件，自动外观时跟随系统明暗。
  4. **测试与验证**：
     - 单测：本地 Windows Node 22 `node --test` → **80/80 PASS**（新增 1 条 `translateEnabled` 默认/关闭/旧配置兼容测试；原 74 条 + 收音机核心 5 条 = 79，本轮 +1 = 80）。
     - 收音机核心真实冒烟：Radio Browser `de1` 镜像可用；`radio-world` 500 条（首条 Classic Vinyl HD US，耗时约 2.9s）、`radio-country JP` 141 条、`radio-search jazz` 161 条、`radio-random` 60 条；Web server `/api/health` 返回 1.3.0。
     - 源码 Electron 探针（`probe-radio-1.3.0.js`）：Radio 模式 500 条且 `kind:'radio'`；搜索 jazz 161；播放 `Jazz24`/`101 SMOOTH JAZZ` 正常（本地 `/stream` relay，readyState 3）；收音机舞台/台标/均衡器渲染正常；收藏/最近/模式切换持久化隔离；字幕可启动（`viewActive=true`，chip 正确）；无 console error。
     - 源码 + Windows 便携包 UI 探针（`probe-ui-1.3.0.js`）：6 个主题预设；ocean 计算 `--bg=#0b1420`、`--accent=#4aa8d8`；自定义 accent `#ff6600` / bg `#101c2c` 变量与 `stateGet().appearance` 实时持久化；dawn `light=true`、`--bg=#f3ede2`、`--fg=#24201b`；重置回 midnight；收音机播放中「翻译 开」→ 点击变为「翻译」且 host/view `translationEnabled=false`；继续启动字幕进入 `active=true`、chip 含“原文”，识别行 `translation=""`（含真实语音“昨天把它修好了。”与“音乐”两种行），悬浮 payload 去重显示原文；再点「翻译」恢复 `翻译 开` 且 host/view `translationEnabled=true`；`consoleErrors=[]`。截图见 `release-1.3.0/verify/ui-portable/`（theme-ocean/custom/dawn、radio-translate-off）。
     - Linux 1.3.0 AppImage 远端 headless 探针：`version=1.3.0`、`sourceSwitch/themeBtn/updateBtn=true`、`ccHidden/translateHidden=true`（Linux 不启用字幕）；切 Radio 后 `radioCount=500`/`firstKind="radio"`；主题弹窗 6 预设，dawn `light=true`/`--bg=#f3ede2`/`--accent=#b0663c`；`state.json` 落盘 `contentMode:"radio"`、`appearance.preset:"dawn"`、`subtitles.translateEnabled:true`、`hy-mt3-1.8b`/`192.168.0.3:1234/v1`/`defaultsVersion:2`；截图 `release-1.3.0/verify/linux-1.3.0-headless.png(.log)`。
     - macOS x64/arm64 zip：远端 `unzip -tq` 无错误；`file` 主程序 x86_64/arm64；`Info.plist` 版本 1.3.0；本地拉回两包 `app.asar` 检查（`release-1.3.0/verify/macos-1.3.0-asar-check.log`）：version 1.3.0、updater/rendererApp/translateEnabledDefault/abortPendingTranslations/subtitleIpc/appearanceState/themePresets/translateButton/radioCore 全 true。未在真实 macOS 设备 GUI 启动。
- 关键文件：
  - 修改：`server/core.js`, `main.js`, `preload.js`, `subtitle.js`, `renderer/app.js`, `renderer/index.html`, `renderer/styles.css`, `renderer/web-bridge.js`, `renderer/icons.js`, `package.json`, `package-lock.json`, `.gitignore`, 文档。
  - 新增：`tests/radio-core.test.js`（5 条）；探针脚本在工作区 `probe-radio-1.3.0.js`、`probe-ui-1.3.0.js`。
- 构建命令：
  - Windows：`npx electron-builder --win portable --x64 --publish never`（`CSC_IDENTITY_AUTO_DISCOVERY=false`）。
  - Linux/macOS：远端 `192.168.0.50` `/tmp/tv120-build/proj-1.3.0`，上传源码压缩包（排除 node_modules/release*/dist/.git/本地 ASR 模型）+ sensevoice/whisper 模型，Docker `node:20-slim`：`npm install --no-audit --no-fund; npx electron-builder --linux AppImage --x64; npx electron-builder --mac zip --x64 --arm64`（设置 `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` 与镜像变量）。
- 发布状态：已提交推送 `main`（代码/文档提交 `6591da53b28e9e78e08292ea7aea18f3e90d34a5`）并发布 GitHub Release `v1.3.0`：release id **`493855504`**，tag `v1.3.0` 指向该提交（`git/ref/tags/v1.3.0` → commit `6591da53b28e9e78e08292ea7aea18f3e90d34a5`）；四平台资产均 `state=uploaded` 且 GitHub API digest 与本地 SHA-256 一致（`release-1.3.0/verify/sha256-local.txt`）：
  - Windows `TV-Atlas-1.3.0-win-x64.exe` asset id **`925029377`**（427,072,396 bytes，`d7447f8ad8afd155b1fed7358f9c186017058f983a9e73037f8877bb4ad5ff43`）
  - Linux `TV-Atlas-1.3.0-linux-x64.AppImage` asset id **`925035415`**（375,404,999 bytes，`470cc2044b7e53c864051190c2de89f9ab059e6b1b99d8be31a4334f4019a90f`）
  - macOS x64 `TV-Atlas-1.3.0-mac-x64.zip` asset id **`925040866`**（363,292,078 bytes，`81ea1f1b3fb00b3673f869ba96a02722e063015ad5519a9ad0e1b8050cfe0899`）
  - macOS arm64 `TV-Atlas-1.3.0-mac-arm64.zip` asset id **`925046068`**（359,141,242 bytes，`f27290afc74ebaebdb6aa841af618d7ba1cc362d6a5c044a4559edf7ebe5023d`）
  - 临时部署 key 已删除并确认 `DEPLOY_KEYS_REMAIN=0`；发布页 <https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.3.0>；旧 `release-1.2.0`–`release-1.2.12` 与旧 Release 全部保留。发布元数据已回填文档（二次文档提交）。

### 本轮迭代：1.2.12（修复旧配置默认翻译模型未切到 hy-mt3-1.8b）— 已完成并发布 GitHub Release v1.2.12

- 需求：用户反馈“hy-mt3-1.8b 模型用这个，目前默认配置还是旧的”。
- 排查：
  - 源码 `subtitle.js` 的 `DEFAULT_SUBTITLE_CONFIG.model` 已是 `hy-mt3-1.8b`、`baseUrl` 已是 `http://192.168.0.3:1234/v1`；1.2.10/1.2.11 打包的 app.asar 内默认配置也是 `hy-mt3-1.8b`；本机 `%APPDATA%\TV Atlas\state.json` 与 `subtitle.log` 已是 `hy-mt3-1.8b`。
  - 根因：1.2.10 只迁移了旧 loopback 地址，没有迁移旧 `state.json` 里已保存的历史默认模型（1.2.9 默认 `hy-mt2-1.8b`、1.2.0–1.2.8 默认 `qwen3-4b-instruct-2507`）；`sanitizeSubtitleConfig` 对已保存模型原样保留。因此从 1.2.9 及更早升级且保留旧配置的用户，界面上仍显示/使用旧模型，看起来“默认配置还是旧的”。1.2.9/1.2.10 文档也写明了旧配置已保存模型名保留，未做迁移。
- 本轮方案（1.2.12）：
  1. 在 `subtitle.js` 增加 `SUBTITLE_CONFIG_VERSION = 2`、`LEGACY_DEFAULT_MODELS`（`hy-mt2-1.8b`、`qwen3-4b-instruct-2507`）与 `migrateLegacySubtitleDefaults(config)`：当配置缺少 `defaultsVersion` 或版本 < 2 时，把历史默认模型映射到 `DEFAULT_SUBTITLE_CONFIG.model`（`hy-mt3-1.8b`），其他自定义模型保留；迁移后写入 `defaultsVersion: 2`。
  2. `sanitizeSubtitleConfig` 输出并保留 `defaultsVersion`；`main.js` 的 `loadState()` 在 sanitize 前调用 `migrateLegacySubtitleDefaults(parsed.settings.subtitles)`，确保旧配置升级/重启后显示并使用 `hy-mt3-1.8b`。
  3. 迁移只针对没有 `defaultsVersion: 2` 的旧配置；迁移后用户在设置中显式改回 `hy-mt2-1.8b` 并保存会保留（`defaultsVersion: 2` 已写入配置），不会每次启动都被强制覆盖。
  4. 补单测：默认配置/版本；旧 `hy-mt2-1.8b`、`qwen3-4b-instruct-2507` 迁移；自定义模型保留；`defaultsVersion:2` 后手动选 `hy-mt2-1.8b` 保留；`sanitizeSubtitleConfig` 设置保存路径保留。
  5. 版本 1.2.12，构建 Windows / Linux / macOS 四平台包并发布 GitHub Release `v1.2.12`（保证 1.2.11 应用内更新器在三个平台都能找到对应资产）；同步 README、HANDOFF、wiki 架构/选型/演进/测试/迭代记录与 `docs/wiki/releases/v1.2.12.md`。
- 验证结果（2026-12-20）：
  - 单测：本地 Node 22 `node --test` → **74/74 PASS**（73 + 新增 1 条旧默认模型迁移单测）。新单测覆盖：默认配置 `model=hy-mt3-1.8b` / `defaultsVersion=2`；无版本旧配置 `hy-mt2-1.8b`、`qwen3-4b-instruct-2507`（含大小写/空白）迁移到 `hy-mt3-1.8b`；旧 loopback `:1234/v1` 地址迁移仍生效；自定义模型保留；写入 `defaultsVersion:2` 后手动改回 `hy-mt2-1.8b` 并保存会保留；`sanitizeSubtitleConfig({model:'hy-mt2-1.8b'}, DEFAULT_SUBTITLE_CONFIG)` 保留。
  - Windows 1.2.12 便携包旧配置迁移探针（`release-1.2.12/verify/win-1.2.12-legacy-migration-probe.png(.log)`）：预置旧 `state.json`（`baseUrl=http://127.0.0.1:1234/v1`, `model=hy-mt2-1.8b`, 无 `defaultsVersion`）后启动便携 exe，经 CDP 读取：`version="1.2.12"`、`configFromApp.baseUrl="http://192.168.0.3:1234/v1"`、`configFromApp.model="hy-mt3-1.8b"`、`defaultsVersion=2`；点击字幕设置后 `modalHidden=false`、模型输入框 `hy-mt3-1.8b`、接口输入框 `http://192.168.0.3:1234/v1`（截图目视确认）；随后在 UI 手动改回 `hy-mt2-1.8b` 保存，`manualSaveAfterMigration.model="hy-mt2-1.8b"` 且 `defaultsVersion=2`，profile `state.json` 最终 `model=hy-mt2-1.8b, defaultsVersion=2`，证明迁移只执行一次、不覆盖迁移后的手动选择。
  - Windows 1.2.12 便携包干净 profile 探针（`release-1.2.12/verify/win-1.2.12-clean-probe.png(.log)`）：`version="1.2.12"`，默认配置/设置弹窗均为 `model="hy-mt3-1.8b"`、`baseUrl="http://192.168.0.3:1234/v1"`、`defaultsVersion=2`。
  - Linux 1.2.12 AppImage 远端 headless 探针（`release-1.2.12/verify/linux-1.2.12-headless.png(.log)`）：`LINUX_PROBE_EXIT=0`；预置同一旧配置后启动，`[exec]` 输出 `version="1.2.12"`、`config.baseUrl="http://192.168.0.3:1234/v1"`、`config.model="hy-mt3-1.8b"`、`config.defaultsVersion=2`；`STATE_AFTER` 的 `state.json` 同样为 `192.168.0.3` / `hy-mt3-1.8b` / `defaultsVersion: 2`；主窗口截图目视正常。注：Linux 不启用字幕（`canUseSubtitles()` 仅 Windows 为 true），设置弹窗不可打开，故 `modalHidden=true`/输入框为空，不影响配置迁移验证。
  - macOS 1.2.12 zip 结构验证（x64 / arm64）：两个 zip `unzip -tq` 均 “No errors detected”；主程序 `file` 分别为 `Mach-O 64-bit x86_64` / `Mach-O 64-bit arm64`；`Info.plist` `CFBundleShortVersionString` 与 `CFBundleVersion` 均为 `1.2.12`；Resources 含 `app.asar`、`app.asar.unpacked` 与 `smart-turn`/`whisper`/`sensevoice`；本地 `@electron/asar` 解出两包 `app.asar` 均验证：`package.json` 版本 `1.2.12`、包含 `updater.js` 与 `renderer/app.js`、`subtitle.js` 含 `SUBTITLE_CONFIG_VERSION = 2` / `migrateLegacySubtitleDefaults` / 默认 `hy-mt3-1.8b`，`main.js` 调用迁移函数。未在真实 macOS 设备上执行 GUI 启动/替换升级。
- 产物（四平台，均本地保留在 `release-1.2.12/`；旧 `release-1.2.0`–`release-1.2.11` 与旧 Release 全部保留）：
  - `TV-Atlas-1.2.12-win-x64.exe`：**427,060,146 bytes**，SHA-256 `EC8D962D6E9817847BDEE6F7953D42DA40A9E55FF78197EB513EE319E5D7A9F1`
  - `TV-Atlas-1.2.12-linux-x64.AppImage`：**375,392,686 bytes**，SHA-256 `D5854231D7AC23212FCBB5C842086CB50C9BAB0CE881B54A2F77E995F653A0FA`
  - `TV-Atlas-1.2.12-mac-x64.zip`：**363,280,508 bytes**，SHA-256 `2782D638677363F0875F16475E344F702FD4CCC9D3B458C20ED3678634393FC5`
  - `TV-Atlas-1.2.12-mac-arm64.zip`：**359,129,672 bytes**，SHA-256 `FE199F25377F0FC868C467FF5FA64B7186CD4DF977B9EF49F8CB07A3CFF631BB`
- 发布状态：已提交推送 `main`（代码/文档提交 `e092f204f05fd6fa6de54dba28e20b0a0dc766c6`）并发布 GitHub Release `v1.2.12`：release id **`489849852`**，tag `v1.2.12` 指向该提交（`git/ref/tags/v1.2.12` → commit `e092f204f05fd6fa6de54dba28e20b0a0dc766c6`）；四平台资产均 `state=uploaded` 且 GitHub API digest 与本地 SHA-256 一致：Windows `TV-Atlas-1.2.12-win-x64.exe` asset id **`909801792`**（427,060,146 bytes）、Linux `TV-Atlas-1.2.12-linux-x64.AppImage` asset id **`909809497`**（375,392,686 bytes）、macOS x64 `TV-Atlas-1.2.12-mac-x64.zip` asset id **`909816672`**（363,280,508 bytes）、macOS arm64 `TV-Atlas-1.2.12-mac-arm64.zip` asset id **`909824124`**（359,129,672 bytes）；临时部署 key 已删除并确认 `DEPLOY_KEYS_REMAIN=0`；发布页 <https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.2.12>；旧 `release-1.2.0`–`release-1.2.11` 与旧 Release 全部保留。发布元数据已回填文档（二次文档提交）。
- 遗留/说明：保持 1.2.11 的限制（无签名/公证、无差分下载、API 限流回退 Atom、macOS 自动替换未实机验证、Linux/macOS 实时字幕未启用）；1.2.12 仅新增一次性默认模型迁移，缓存 key（含模型名，因此从 hy-mt2 迁移到 hy-mt3 后旧 hy-mt2 缓存不会复用）、断句、翻译参数与 UI 行为不变。

### 本轮迭代：1.2.11（多系统版本打包 + GitHub 一键升级）— 已完成并发布 GitHub Release v1.2.11

- 需求与背景（用户原话：“增加多系统版本打包，github一键升级功能”）：
  - 基线：1.2.0 之后最新多平台包停留在 1.2.0，1.2.1–1.2.10 只构建了 Windows 便携包；应用内没有检查更新/下载/安装能力，需要手动从 GitHub Releases 找对应文件。
  - 目标：产出 Windows / Linux / macOS 四平台 1.2.11 包；应用内可从 GitHub Release 检查新版本、流式下载并校验 SHA-256、一键安装并重启；补齐可复现的 GitHub Actions 多平台构建 workflow。
- 调研与选型（详见 `docs/wiki/02-technology-options.md` 第 6.7 节）：
  - 升级器：`electron-updater` 更适配 NSIS/DMG/AppImage 等安装器并依赖签名/发布元数据，对 Windows portable 单文件 exe 与未签名 macOS zip 的自动替换支持不完整；采用自研纯 Node `updater.js` + 主进程状态机 + 三平台 helper，直接以现有 GitHub Release 资产为数据源。
  - 检查更新数据源：GitHub API `releases/latest` 优先（含 assets digest 可校验 SHA-256，12s 超时）；失败/限流回退 `releases.atom` 解析最新 tag，按统一命名构造下载地址（无 digest）。
  - 资产命名统一：`platformAssetTarget(platform, arch)` → `win32/x64: win-x64 + .exe`、`linux/x64: linux-x64 + .AppImage`、`darwin/x64|arm64: mac-x64|mac-arm64 + .zip`；`expectedAssetName` → `TV-Atlas-<version>-<platformKey>.<ext>`，与 electron-builder 三平台 `artifactName` 一一对应。
  - 安全边界：`validateAssetUrl` 仅允许 `https://github.com/fuermos/tv-atlas-extended/releases/download/` 且拒绝 userinfo；`safeAssetFilename` 禁止路径分隔符与 `..`；下载写 `.part`，校验大小与 `sha256:<hex>` 后原子重命名，失败清理 `.part`，同名且哈希匹配文件复用。
  - 安装策略：Windows portable 由 detached PowerShell helper 等旧 PID 退出后 `Start-Process` 新版并写 `<userData>/updates/upgrade.log`；Linux 若有 `APPIMAGE` 则 detached bash helper 等退出后备份 `.bak-<version>-<timestamp>`、复制 `.new-$$` 并原子替换（失败恢复）、`nohup` 启动，无 `APPIMAGE` 直接 `chmod +x` 启动下载包；macOS 从 `app.getPath('exe')` 向上定位 `.app`，父目录不可写/`/Volumes`/AppTranslocation 回退 manual + `showItemInFolder`，否则 `ditto -x -k` 解压并备份替换、清理隔离属性、`open -n`，失败恢复备份。均未做代码签名/公证。
  - 多平台构建：实际四平台制品由本机 Windows + 远端 `192.168.0.50` Docker `node:20-slim` 交叉构建（沿用镜像加速与跳过 onnxruntime CUDA 下载）；另新增 `.github/workflows/build-release.yml`（`workflow_dispatch`，可选 `release_tag`，Node 22 三平台矩阵，完成 `npm ci`/`model:fetch`/`npm test`/electron-builder/upload-artifact，填 `release_tag` 时 `gh release upload --clobber`）。
- 落地改动：
  1. 新增 `updater.js`：`GITHUB_OWNER='fuermos'`、`GITHUB_REPO='tv-atlas-extended'`、`RELEASES_PAGE_URL`、`RELEASES_API_URL`、`RELEASES_ATOM_URL`、`ASSET_DOWNLOAD_PREFIX`；`parseVersion/compareVersions/isNewerVersion`、`platformAssetTarget`、`expectedAssetName`、`selectAsset`、`checkForUpdate`（API→Atom 回退）、`validateAssetUrl`、`safeAssetFilename`、`parseDigest`/`sha256File`、`downloadAsset`（流式 `.part` + 进度 + size/SHA-256 校验 + 复用 + 原子重命名）。
  2. 新增 `tests/updater.test.js` 10 条（全 mock fetch、无外网）：semver/平台映射/资产选择/API 与 Atom 回退/缺当前平台资产返回 `assetError`/URL 白名单与非法文件名/下载进度与 SHA-256 及复用/下载 digest 不匹配清理 `.part`。
  3. `main.js`：`UPDATES_DIR = path.join(DATA_DIR, 'updates')`；更新状态 `phase/currentVersion/platform/arch/latestVersion/updateAvailable/releaseUrl/targetLabel/assetName/assetSize/notes/publishedAt/source/received/total/percent/filePath/message/error/checkedAt`；`runUpdateCheck`/`runUpdateInstall`/`sendUpdateStatus`（`update-status` 广播）、`updateCheckPromise` 并发复用；启动 4 秒后静默检查一次；三平台 helper `scheduleWindowsUpgrade`/`scheduleLinuxUpgrade`/`scheduleMacUpgrade`；新 IPC `update:get-state`、`update:check`、`update:install`、`update:open-release`（仅本项目 releases URL）、`update:show-downloaded`（仅 `UPDATES_DIR` 内文件）；托盘与 macOS 应用菜单新增 `Check for Updates…`（`update-open` 事件）。
  4. `preload.js`：暴露 `updateGetState/updateCheck/updateDownloadAndInstall/updateOpenRelease/updateShowDownloaded/onUpdateStatus/onUpdateOpen`。
  5. `renderer/index.html`、`renderer/styles.css`、`renderer/app.js`、`renderer/icons.js`：顶部 `#updateBtn` 下载图标（发现更新红点、检查中旋转、web 模式隐藏）；更新弹窗 `#updateModal`（当前版本/平台、`#updateStatusText`、`#updateProgress/#updateProgressFill`、`#updateNotesField/#updateNotes`、结果行 `#updateResult`、按钮“检查更新/下载并一键升级/打开下载目录/打开发布页/关闭”）；Esc/点击遮罩关闭；修复 `.sub-field[hidden]` 被 `display:flex` 覆盖导致空 notes 框可见（`.sub-field[hidden], .update-dialog .sub-btn[hidden] { display:none }`）；文案对当前版本 > 最新 Release 时显示“当前版本 vX 高于 GitHub 最新 Release vY，无需更新”；debug hook 暴露 `updateState/applyUpdateStatus/openUpdateModal/closeUpdateModal/checkForUpdates`。
  6. `package.json` / `package-lock.json` / `.gitignore`：版本 1.2.11，`scripts.test='node --test'`，`build.files` 加入 `updater.js`，三平台 `artifactName` 更新为 `TV-Atlas-1.2.11-*`，忽略 `release-1.2.11/`。
  7. `.github/workflows/build-release.yml`（新增）：`workflow_dispatch`（可选 `release_tag`）；jobs `windows-x64`（windows-latest）、`linux-x64`（ubuntu-latest）、`macos`（macos-latest）；步骤 `npm ci`（`ONNXRUNTIME_NODE_INSTALL_CUDA=skip`）→ `npm run model:fetch` → `npm test` → electron-builder `--publish never` → `actions/upload-artifact@v4`；`release_tag` 非空时 `gh release upload ... --clobber`。
  8. 文档：同步 `HANDOFF.md`、`README.md`、`docs/wiki/README.md`、`01-architecture.md`、`02-technology-options.md`（新增 6.7）、`03-evolution.md`（阶段十五 1.2.11）、`04-testing-and-release.md`、`05-iteration-log.md`、新建 `docs/wiki/releases/v1.2.11.md`。
- 验证（2026-12-20）：
  - 单测：`node --test` → **73/73 PASS**（本地 Windows Node 22；含新增 `tests/updater.test.js` 10 条）。`.github/workflows/build-release.yml` 用 `js-yaml` 解析通过（jobs=`windows-x64,linux-x64,macos`）。
  - 开发态 Electron 探针：更新弹窗正常打开；真实 GitHub API 检查返回最新 `v1.2.10`（`source=api`），当前开发版 `1.2.11` 更高 → `phase=up-to-date`；修复 CSS 后复测空 notes 框消失；通过 `applyUpdateStatus` 注入 `available`（最新 `v1.2.12`）验证红点、`notesHidden=false`、`installHidden=false`、按钮“下载并一键升级”、状态文案“发现新版本 v1.2.12（当前 v1.2.11） · Windows x64 便携版 · 407.3 MB”。
  - Windows 1.2.11 便携包干净 profile 探针（`release-1.2.11/verify/win-1.2.11-portable-probe.png(.log)`）：exit=0；`beforePhase=idle`、`resultPhase=up-to-date`、`modalVisible=true`、`statusText="当前版本 v1.2.11 高于 GitHub 最新 Release v1.2.10，无需更新"`、`current="v1.2.11"`、`platform="Windows x64"`、`source="api"`、`error=""`、`latestVersion="1.2.10"`；截图目视正常。
  - Linux 1.2.11 AppImage headless 探针（远端 `--appimage-extract` + `--ozone-platform=headless`，证据 `release-1.2.11/verify/linux-1.2.11-headless.png(.log)`）：`LINUX_PROBE_EXIT=0`；`resultPhase=up-to-date`、`modalVisible=true`、`current="v1.2.11"`、`platform="Linux x64"`、`statusText="当前版本 v1.2.11 高于 GitHub 最新 Release v1.2.10，无需更新"`、`source="api"`、`error=""`；截图目视正常。
  - macOS 1.2.11 zip 结构验证：x64/arm64 两包 `unzip -tq` 均 “No errors detected”；`file` 主程序分别为 `Mach-O 64-bit x86_64` / `Mach-O 64-bit arm64`；`Info.plist` `CFBundleShortVersionString` 与 `CFBundleVersion` 均为 `1.2.11`；Resources 含 `app.asar`、`app.asar.unpacked` 与 `smart-turn/models`（及 whisper/sensevoice 模型）；本地 `@electron/asar` 解出 arm64 `app.asar` 验证 `package.json` version `1.2.11` 且包含 `updater.js`、`renderer/app.js`。未在真实 macOS 设备上执行 GUI 启动/替换升级。
  - 环境备注：远端 Docker `node:20-slim` 缺 `node:sqlite`，容器内 `npm test` 为 64/73（9 条 SQLite 相关失败），故交叉构建去掉容器测试；本地 Node 22 全量 73/73，CI workflow 使用 Node 22 可跑全量单测。
- 产物（四平台，均本地保留在 `release-1.2.11/`；旧 `release-1.2.0`–`release-1.2.10` 与旧 Release 全部保留）：
  - `TV-Atlas-1.2.11-win-x64.exe`：**427,059,819 bytes**，SHA-256 `8F9BBD671F337434DD6FFC03FDCCE44792B97932EDCA49BD6B7A1B06ABCADF59`
  - `TV-Atlas-1.2.11-linux-x64.AppImage`：**375,392,705 bytes**，SHA-256 `8F7A77F6A451A69572541E6140B277F9980B0071BCB1BABF44FFAECA537CA178`
  - `TV-Atlas-1.2.11-mac-x64.zip`：**363,280,231 bytes**，SHA-256 `9187970DD7939BA623239E5C946B4892CC998047C4E4F800CB0DD2C9F71CC632`
  - `TV-Atlas-1.2.11-mac-arm64.zip`：**359,129,395 bytes**，SHA-256 `804DE9E36B353E5718D61FF0D092FB0DCC6F893DADCD94CD678C70352F753214`
- 发布状态：已提交推送 `main`（提交 `66a484cb59124a7b5179933029bc770926dc46f0`）并发布 GitHub Release `v1.2.11`：release id **`489695101`**，tag `v1.2.11` 指向该提交（`git/ref/tags/v1.2.11` → commit `66a484cb59124a7b5179933029bc770926dc46f0`）。临时部署 key 已删除并确认仓库 deploy keys 为空（`DEPLOY_KEYS_REMAIN=0`）。四平台资产均已上传并通过 GitHub API 核对 `state=uploaded`、大小与 digest 和本地 SHA-256 一致：

| 资产 | asset id | 大小（bytes） | API digest（sha256） |
| --- | ---: | ---: | --- |
| `TV-Atlas-1.2.11-win-x64.exe` | `908975634` | 427,059,819 | `8f9bbd671f337434dd6ffc03fdcce44792b97932edca49bd6b7a1b06abcadf59` |
| `TV-Atlas-1.2.11-linux-x64.AppImage` | `908981303` | 375,392,705 | `8f7a77f6a451a69572541e6140b277f9980b0071bcb1babf44ffaeca537ca178` |
| `TV-Atlas-1.2.11-mac-x64.zip` | `908989291` | 363,280,231 | `9187970dd7939ba623239e5c946b4892cc998047c4e4f800cb0dd2c9f71cc632` |
| `TV-Atlas-1.2.11-mac-arm64.zip` | `908994164` | 359,129,395 | `804de9e36b353e5718d61ff0d092fb0dcc6f893dadcd94cd678c70352f753214` |

  发布页：<https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.2.11>；发布元数据已回填至 README / wiki / release 文档（二次文档提交）。
- 遗留/说明：无代码签名/公证；无差分下载（每次完整下载约 350–430MB）；GitHub API 未认证限额约 60 次/小时，超限回退 Atom（无 digest 校验）；未在真实 macOS 实机验证自动替换/升级 helper（仅 zip/架构/版本/asar 结构检查，自动替换失败/只读路径设计回退 manual）；Linux/macOS 实时字幕仍未启用；1.2.10 及更早版本无更新器，首次需手动下载 1.2.11；GitHub Actions workflow 尚未实际触发运行（本次四平台制品由本机 Windows + 远端 Docker 交叉构建并上传）。

### 本轮迭代：1.2.10（Hy-MT3 via LM Studio + 官方翻译调用参数 + 字幕体验增强）— 已提交推送并发布 GitHub Release v1.2.10

- 需求与背景：
  - 用户要求下一轮使用 LM Studio 中的 `hy-mt3-1.8b`，与上一轮 GitHub 调研推荐的改进一起做；明确“mt3 先用 lm studio 的，做到一起，使用方不一定有显卡能跑”，即**不内置 llama.cpp / GGUF 权重**，仍通过 OpenAI 兼容 HTTP 接口调用。
  - 用户明确模型地址要指向 `192.168.0.3`，不要用 `127.0.0.1`；已确认 LM Studio `http://192.168.0.3:1234/v1/models` 返回 `hy-mt3-1.8b`、`hy-mt2-1.8b`、`qwen/qwen3-4b-2507` 等，`hy-mt3-1.8b` 已加载。
  - 1.2.9 基线：HEAD `c9df4a0`，默认模型 `hy-mt2-1.8b`，默认地址 `http://127.0.0.1:1234/v1`，system prompt + temp 0 + max_tokens 140/180，58/58 单测通过，Release v1.2.9 已发布。
- 本轮范围（1.2.10）：
  1. **默认模型/地址**：`DEFAULT_SUBTITLE_CONFIG.model -> 'hy-mt3-1.8b'`，`baseUrl -> 'http://192.168.0.3:1234/v1'`；`sanitizeSubtitleConfig` 将旧默认 loopback（`127.0.0.1`/`localhost` 的 LM Studio `:1234/v1`）迁移到新默认地址，其他自定义地址与已保存模型保持不覆盖。
  2. **翻译调用 p2**：改走 Hy-MT3 官方推荐的短单轮指令（无 system prompt），采样参数 `temperature 0.7 / top_p 0.6 / top_k 20 / repetition_penalty 1.05`，`max_tokens` 按原文长度动态限制在 128–512；术语表占位符存在时追加“原样保留 ⟦G1⟧ 等占位符”指令；`TRANSLATION_PROMPT_VERSION` 升到 2（缓存 key 变 `p2`，旧 p1 自动失效，不删旧缓存文件）。
  3. **字幕体验**：设置弹窗增加本次会话延迟指标（首字幕/首译文/已翻译句数）；保留会话语义完整的历史字幕记录并支持导出 TXT/CSV/SRT（保存对话框由用户触发）；新增独立置顶透明悬浮字幕窗（默认关闭，可拖拽/调字号/透明度，显示最近字幕，不依赖主窗口可见）。
  4. **文档/版本/发布**：版本 1.2.10，Windows 便携包构建与干净 profile 探针，更新 HANDOFF/README/wiki/release 文档，提交推送 GitHub 并发布 Release v1.2.10（旧 Release/产物保留）。
- Prompt/参数 A/B（LM Studio `192.168.0.3:1234/v1`，stream=true，10 条多语测试句）：
  - `hy-mt3-1.8b`：current system+temp0 avgFirst 107ms / avgTotal 227ms；official_t0 93/215；**official_params 51/198**；official_ctx_params 65/273；official_ctx_embed 122/417。
  - `hy-mt2-1.8b`：current 235/370；official_t0 184/423；**official_params 86/387**；official_ctx_params 220/406；official_ctx_embed 156/482。
  - 质量观察：Hy-MT3 在日/韩/英长句更简洁准确（如“政府今日宣布，新政策将于下个月生效，影响全国数百万家庭。”）；官方短指令+官方采样首 token 最快；占位符测试所有变体均保留 `⟦G1⟧`/`⟦G2⟧`；上下文消息变体增加延迟且本轮用例无质量收益，因此 1.2.10 先采用纯单轮官方 prompt，上下文仅保留给后续按需评估。注：LM Studio 流式首个 chunk 有约 25–40ms/400ms 级调度抖动，以上为单轮样本，后续用真实字幕 e2e 做最终验证。
- 落地改动：
  1. `subtitle.js`：
     - `DEFAULT_SUBTITLE_CONFIG.baseUrl` → `'http://192.168.0.3:1234/v1'`，`model` → `'hy-mt3-1.8b'`；新增 `isLegacyLoopbackLmStudioUrl`，`sanitizeSubtitleConfig` 把旧默认 `127.0.0.1`/`localhost`/`[::1]` 的 `:1234/v1` 迁移到新默认，其他自定义地址/模型保留；新增 `overlayEnabled:false` / `overlayFontSize:24` / `overlayOpacity:0.85` 校验。
     - `TRANSLATION_PROMPT_VERSION` 1→**2**；`buildTranslationBody` 改为 Hy-MT3 官方单轮 user 指令（无 system prompt，不附带上一句上下文消息），采样参数 `temperature 0.7 / top_p 0.6 / top_k 20 / repetition_penalty 1.05`，`max_tokens` 动态 `clamp(128, 512, len*2 + stream?48:64)`；含术语表占位符 `⟦Gn⟧` 时使用带“原样保留占位符”说明的指令。缓存 key 变 `v3|zh-Hans|p2|...`，旧 p1 行不再被新 key 命中（不删除旧库，按 TTL/LRU 自然淘汰）。
  2. 新增 `subtitle-export.js`（纯函数）：导出字幕记录为 TXT、CSV（UTF-8 BOM，供 Excel）或 SRT（按本会话毫秒时间，重叠自动裁剪），过滤 discard/纯音乐/空行，限制单条长度与总数；新增 `tests/subtitle-export.test.js` 4 条单测。
  3. `main.js` / `preload.js`：
     - 独立悬浮字幕窗：透明无边框 `BrowserWindow`、`alwaysOnTop`（`showInactive` 不抢焦点）、`skipTaskbar`、可拖拽/调整大小、位置尺寸存 `state.settings.overlayBounds`；新 IPC `subtitle:overlay-sync`（渲染层→主进程→悬浮窗）、`subtitle:overlay-state`、`overlay:update` 事件；开关跟随 `subtitleConfig.overlayEnabled`，退出时销毁；加载 `renderer/overlay.html`。
     - 导出 IPC `subtitle:export-history`：用户点击导出后弹系统保存对话框（默认文件名 `tv-atlas-subtitles-<时间戳>.<fmt>`，UTF-8 写入）；无记录时返回错误不弹窗。
  4. `renderer/app.js`、`renderer/index.html`、`renderer/styles.css`、新增 `renderer/overlay.html` + `renderer/overlay.js`：
     - 设置弹窗：模型输入框加 datalist（`hy-mt3-1.8b` / `hy-mt2-1.8b`）；新增独立悬浮窗开关、字号（14–40，显示 px）、透明度（30–100%，存 0.3–1）、会话延迟状态行（首字幕/首译文/已记录句数）、导出格式下拉（CSV/SRT/TXT）与导出按钮；Redis 占位符改为 `redis://host:6379/0`，不再显示 127.0.0.1。
     - 会话指标：开始采集成功时置 `startedAt`，首个原文/译文到达记录相对耗时；字幕历史跨行保留（最多 2000 条，停止后保留供导出，新会话开始清空）；`subtitle-result` final 记录起止毫秒与原文/译文，discard 同步移除。
     - 悬浮窗同步：`updateSubtitleUI` 节流 30ms 推送最近 2 行与可见状态；overlay 页展示最新行原文（可选）+大号译文、pending“翻译中…”、音乐行与错误色，支持字号/透明度/仅显示当前活动的配置，拖动区域为整卡。
     - 调试对象 `window.__tvAtlasDebug.subtitleState()` 增加 `latency`、`historyCount`、`overlayPayload`；暴露 `exportSubtitleHistory`。
  5. `package.json` / `package-lock.json`：版本 1.2.10，三平台 artifactName 更新为 `TV-Atlas-1.2.10-*`，`build.files` 加入 `subtitle-export.js`；`.gitignore` 增加 `release-1.2.10/`。
- 验证（2026-12-20）：
  - 单测：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js tests/translation-dictionary.test.js tests/smart-turn.test.js tests/subtitle-export.test.js` → **63/63 PASS**（新增默认模型/地址迁移/官方 prompt 参数/占位符指令/悬浮窗配置/导出 4 条）。
  - 默认配置真实 LM Studio 冒烟：`testTranslation(DEFAULT_SUBTITLE_CONFIG)` → `{"ok":true,"ms":210,"translation":"大家好，欢迎来到直播。","model":"hy-mt3-1.8b"}`。
  - 真实 SenseVoice + LM Studio `hy-mt3-1.8b` e2e（`192.168.0.3:1234/v1`，100ms 切片）：
    - 韩语 `ko_live.wav`：首译文 1284ms，final 4117 / 8262 / 8331ms，requests=6，SQLite 落盘 2 条，短语包 exact 4 次；最终译文 `大家好，今天我会为大家带来一些新的消息。` / `这次消息真的是令人惊讶的内容，一起来看看吧。` / `走吧。`；翻译 final 179ms（first 73ms）。对比 1.2.8/hy-mt2 基线 final 4105/7915/8090ms，量级一致（LM Studio 调度有抖动）。
    - 日语 `test_wavs_ja.wav`：首译文 1701ms，final 5194 / 7084ms，requests=5；最终译文 `我们中学实行盒饭制度，如果带不进去的话需要支付50日元。` / `购买店铺学校售卖的面包。`。
    - 持久化缓存 cold/warm（同 dataDir 新建第二引擎）：cold `requests=6 sqliteEntries=2 cumulativeHits=0 hitRows=0 writes=2` → warm `requests=4 sqliteEntries=2 cumulativeHits=2 hitRows=2 diskHits=2 writes=0`，`PASS_CHECKS` 全 true；p2 key 生效。
  - Windows 1.2.10 便携包构建：exe **427,047,082 bytes**，SHA-256 `73B3EE34EA236412C3F1BF74654D960056CFDFE542B42EEB64D048D39DF38DC6`。
  - 干净 profile 便携 exe 探针（`release-1.2.10/verify/win-1.2.10-portable-probe.png(.log)`）：exit=0；`version=1.2.10`；`cfg.model/baseUrl` 与 `state.config` 及弹窗输入框均为 `hy-mt3-1.8b` / `http://192.168.0.3:1234/v1`，`modelDefaultOk=true`；`subtitleTest` 返回 `{ok:true, model:"hy-mt3-1.8b", ms:98, translation:"大家好，欢迎收看直播。"}`；双 ASR 与 Smart Turn ready；`overlayControlsPresent=true`、重开弹窗仍默认关闭、字号 24px/透明度 85%、导出选项 `["csv","srt","txt"]`、空记录点击导出提示“暂无可导出的字幕记录…”；`overlayCheck`: 启用后 `created=true, visible=false` → sync 两行后 `visible=true, lineCount=2, config={fontSize:24,opacity:0.85,showOriginal:true}` → 关闭后 `enabled=false, visible=false`。另用 `overlay-shot.js` 本地 Electron 渲染 `renderer/overlay.html` 预览确认两行双语显示正常（`release-1.2.10/verify/win-1.2.10-overlay-preview.png`）。
- 未纳入本轮/后续可评估：FireRedVAD / 神经 VAD（本轮未换能量 VAD，保留 1.2.8 Smart Turn 端点）、内置 llama.cpp/本地权重（用户明确先用 LM Studio）、上一句上下文消息（本 A/B 延迟增加且样本无质量增益）、Linux/macOS 1.2.10 构建（字幕仍仅 Windows；旧 1.2.0 多平台包保留）。
- 发布状态：已提交推送 `main`（提交 `66b760ced5172c1e31c57bf58afe64169b35debd`）并发布 GitHub Release `v1.2.10`：release id **`489636369`**，tag `v1.2.10` 指向该提交，Windows 资产 `TV-Atlas-1.2.10-win-x64.exe` asset id **`908674166`**（`state=uploaded`，427,047,082 bytes，API digest `sha256:73b3ee34...38dc6` 与本地一致，下载 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.10/TV-Atlas-1.2.10-win-x64.exe>）；临时部署 key 已删除并确认仓库 deploy keys 为空；旧 Release 与 `release-1.2.0`–`release-1.2.9` 目录均保留。

### 本轮迭代：1.2.9（默认翻译模型改为 hy-mt2-1.8b）— 已完成并发布 GitHub Release v1.2.9

- 需求：用户发现新版本干净配置里翻译模型默认变成千问（`qwen3-4b-instruct-2507`），明确要求“用这个 hy-mt2-1.8b”。
- 原因：`DEFAULT_SUBTITLE_CONFIG.model` 自 1.1.3 起一直是 `qwen3-4b-instruct-2507`（早期通用 Qwen 配置），1.2.2–1.2.8 的优化与实测虽都使用 `hy-mt2-1.8b`，但默认值一直未同步；新版本/干净 profile 首次打开因此显示 Qwen。
- 改动：
  1. `subtitle.js`：`DEFAULT_SUBTITLE_CONFIG.model` 改为 `'hy-mt2-1.8b'`；`sanitizeSubtitleConfig` 对缺省/空白模型名补新默认，已保存的自定义模型名（含用户显式保存的 Qwen）保持不覆盖。
  2. `tests/translation-scheduling.test.js`：新增“默认翻译模型为 hy-mt2-1.8b、旧配置缺省补齐、自定义模型保留”单测。
  3. `package.json` / `package-lock.json`：版本升 1.2.9，三平台 artifactName 更新为 `TV-Atlas-1.2.9-*`；`.gitignore` 增加 `release-1.2.9/`；1.2.0–1.2.8 旧目录与旧 Release 全部保留。
  4. `README.md`、`docs/wiki/**`：当前默认模型、快速配置步骤（LM Studio 加载 `hy-mt2-1.8b`）、架构默认配置、选型/演进/测试发布/迭代记录与 Release 文档同步更新。
- 验证：
  - 单测 **58/58 PASS**（`music-classification` / `translation-scheduling` / `translation-cache-store` / `translation-dictionary` / `smart-turn`）。
  - 默认配置真实 LM Studio 冒烟：`testTranslation()` 使用 `DEFAULT_SUBTITLE_CONFIG`，返回 `{ok:true, model:"hy-mt2-1.8b", ms:430, translation:"大家好，欢迎观看直播。"}`（未显式传模型名，证明走默认值）。
  - Windows 1.2.9 便携包干净 profile 探针 exit=0：`version=1.2.9`；`cfg.model="hy-mt2-1.8b"`、`state.config.model="hy-mt2-1.8b"`、弹窗模型输入框 `#subtitleModel` 值为 `hy-mt2-1.8b`（`modelDefaultOk=true`）；`subtitleTest(cfg)` 返回 `{ok:true, model:"hy-mt2-1.8b", ms:499, translation:"大家好，欢迎观看直播。"}`；双 ASR 与 Smart Turn ready；缓存统计/短语包/文案正常；证据 `release-1.2.9/verify/win-1.2.9-portable-probe.png(.log)`。
- 产物：`release-1.2.9/TV-Atlas-1.2.9-win-x64.exe`，**427,040,296 bytes**，SHA-256 `482539B3E0D96167421D9C2F596B743032E8D722CA14B4043249114B0B3CE988`（旧 1.2.0–1.2.8 产物全部保留）。
- 发布：GitHub Release `v1.2.9` 已发布：release id `489139880`，tag `v1.2.9` 指向提交 `316105a`，Windows 资产 `TV-Atlas-1.2.9-win-x64.exe` asset id `906233872`（`state=uploaded`，427,040,296 bytes，API digest `sha256:482539b3e0d96167421d9c2f596b743032e8d722ca14b4043249114b0b3ce988` 与本地一致），下载地址 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.9/TV-Atlas-1.2.9-win-x64.exe>；1.2.0–1.2.8 旧 Release 与资产全部保留。
- 遗留/说明：
  - 已有 `state.json` 中已保存过 `model` 的用户不强制覆盖（避免静默改掉用户自定义模型）；如果旧配置里已经存了 `qwen3-4b-instruct-2507`，在字幕设置里把模型名改成 `hy-mt2-1.8b` 保存，或换用全新用户目录/便携干净配置即可。
  - 未构建 Linux/macOS 1.2.9（1.2.0 多平台包保持现状；实时字幕仍仅 Windows）。
  - 本次仅改默认模型名与文档/版本，不改变缓存 key、断句、翻译提示词或其他行为。

### 本轮迭代：1.2.8（缓存可见性/质量治理 + 音频断句完整度判断 + Smart Turn 语义端点）— 已完成并发布 GitHub Release v1.2.8

- 需求：用户反馈“翻译缓存感觉没用上、放了一段时间也没看到数据”，并要求优化音频断句规则、判断完整句子；确认按 1.2.8 方案执行（只做 Windows，保留 1.2.0–1.2.7 旧产物）。
- 实现：
  1. **缓存统计修复**：`getCacheStats` 改为 async 并 `await translationCacheStore.stats()`，返回 `{...storeStats, dictionary, smartTurn}`，修复 UI 永远显示 0；SQLite `stats()` 新增 `cumulativeHits`（`SUM(hit_count)`）与 `hitRows`（`hit_count>0` 行数）；设置弹窗打开期间每 2 秒静默刷新，显示“磁盘累计命中 X 次 / Y 条”。
  2. **缓存治理与 key v3**：`v3|zh-Hans|p1|<baseUrl>|<model>|g<glossaryHash>|<normalized>`；`normalizeComparableSource` 增加 NFKC；新增 `getGlossaryHash()`（SHA-256 前 12 位，空为 `none`）；归一化长度 `<4` 不落持久化（`MIN_PERSIST_CACHE_CHARS=4`）；草稿 partial 仅 `{memoryOnly:true}` 读写内存 LRU，不落 SQLite/Redis；final 复用 speculative/partial 时写最终 key；最终句持久化。**旧缓存兼容**：无术语表（`g=none`）时 v3 未命中会回退按 v2 key 查询 SQLite/Redis，命中后读透返回并异步写入 v3（日志 `translate cache migrated v2->v3`），避免升级后旧缓存变死数据；有术语表时不复用 v2，防止绕过术语保护。
  3. **单飞合并**：`createTranslationSingleflight` 合并同缓存 key 并发请求；finalizing SenseVoice 时先 `startSpeculativeTranslation` 再 `abortPartialTranslation`，speculative 可 join 在途 partial 并在其取消后继续请求。
  4. **断句完整度**：新增 `evaluateSentenceCompleteness`、`decideSilenceEndpoint`、`pickUtteranceEvaluationText`、`currentUtteranceAssessment`；`shouldEarlyFinalizePartial` 改为取最长/最新 hypothesis 且仅 `complete && strongEnding` 提前收句；`REALTIME_VAD` 保留 `silenceEndMs=280`、`maxUtteranceMs=3400`、`partialIntervalMs=280`，新增 `maxUtteranceExtendMs=5200`、`ambiguousSilenceEndMs=600`、`incompleteSilenceEndMs=900`；SenseVoice 280ms 停顿后评估完整度：强完整句立即收句；否则 pending 等待 Smart Turn（220ms 预算，超时/不可用回退文本规则），未完成最长续 900ms、不确定 600ms 或 `turn>=0.5`、完整但弱结尾用 `prob<0.35` 延长；续接型且总长≥3400ms 可延至 5200ms，其余 3400ms 收句；语音恢复清除 pending 允许跨短停顿合并；Whisper 保持 280ms 静音端点。日/韩完整度规则增强（日文续接助词/连接词、终结形式与 `いらっしゃいませ` 等问候语；韩语终结形式优先于续接后缀）。`finishUtterance` 日志带 `reason=`。
  5. **pending 端点 timer 修复**：新增 `clearPendingEndpoint`/`evaluatePendingEndpoint` 与 220ms `setTimeout` 唤醒，`.finally` 在预测完成后也触发评估，修复“整段音频一次性推送/音频帧停止时 pending 永不收句”导致的集成超时；stop/endCapture/finish/噪声丢弃/语音恢复均清理 timer。
  6. **Smart Turn v3.2**：新建 `smart-turn.js`，`prepareTurnAudioWindow(pcm)` 取末尾最多 8s（128000 samples）Float32 前端补零、Int16/32768；懒加载 `onnxruntime-node@1.20.1`，`InferenceSession.create`，输入 `audio [1,128000]` float32，输出 `probability` 0..1 clamp，并发 `canPredict=false`，失败静默回退；模型 `soniqo/Smart-Turn-v3.2-ONNX` int8，BSD-2-Clause，11,123,370 bytes，SHA-256 `00CD131551E8D1E9011F31345EDB632A26116DD83E159782C4DDFF610718EA31`；`tools/fetch-smart-turn-model.js` 下载并校验；`smart-turn/models/` 随包 `extraResources` 到 `resources/smart-turn/models`；`getStatus().smartTurn` 与 `getSmartTurnStatus()` 暴露状态。
  7. **UI/许可/打包**：缓存状态显示“磁盘累计命中 X 次 / Y 条”“语义断句 Smart Turn 已就绪/文本规则”；新增 `licenses/Smart-Turn-BSD-2-Clause.txt`，`THIRD_PARTY_NOTICES.md` 补充 Smart Turn 模型来源与许可；`package.json` 版本 1.2.8、`artifactName` 更新、新增 `model:fetch:smart-turn`；`build.files` 加 `smart-turn.js`；`.gitignore` 加 `release-1.2.8/`、`smart-turn/models/`。
- 验证（全部通过）：
  - 单测 **57/57 PASS**：`tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js tests/translation-dictionary.test.js tests/smart-turn.test.js`（新增覆盖完整度/端点决策/单飞/persistable/日文问候/async 统计/v3 key/cumulativeHits/memoryOnly/术语哈希/legacy key/音频窗口/模型降级/真实模型推理）。
  - Smart Turn 模型实测（`smart-turn-probe.js`，load 51ms）：日/韩/英/日文测试 wav 在 25/50/70/85/100% 位置的概率，句末显著升高（如 `pack_ja` 70/85/100% = 0.174/0.009/0.966；`pack_en` 100% = 0.987；`ko_live` 100% = 0.956），句中停顿通常低，符合语义端点预期。
  - 真实 SenseVoice + LM Studio `hy-mt2-1.8b` e2e：日文 `pack_ja.wav` 3 句 final 全短语包 exact（大家好/那么开始吧/今天就到这里），final 1976/4553/6927ms，reason `silence_complete`/`early_punct`/`silence_complete`，Smart Turn ready；英文 `pack_en.wav` 4 句全 `silence_complete`（1602/4002/6186/8678ms），requests=0 全 exact；韩语 `ko_live.wav` final 4105/7915/8090ms、requests=6、SQLite 2 条（长句 3424ms `maxlen`，短尾句 `silence_turn` turn=0.99 352ms）。
  - 持久化缓存双会话 e2e（同 dataDir 新建第二个引擎）：run1 cold `requests=6 sqliteEntries=2 cumulativeHits=0 writes=2`；run2 warm `requests=4 sqliteEntries=2 cumulativeHits=2 hitRows=2 diskHits=2 memHits=0 writes=0`；`PASS_CHECKS` 全 true（草稿/短碎片不落盘）。
  - 旧缓存 v2 读透迁移 e2e（预置 2 条 v2 韩语句子）：final 复用旧译文，`requests=4`，`sqlite entries=4 (2 v2 + 2 v3)`、`cumulativeHits=2`、`diskHits=2`、`writes=2`，日志 2 条 `translate cache migrated v2->v3 layer=sqlite`。
  - 音乐/语音集成回归 **7/7 PASS**（`integration-128.js`，含 Whisper 纯音乐/英文翻译）。
  - 便携 exe 干净 profile 探针 exit=0：`version=1.2.8`；SenseVoice + Whisper 双引擎 ready；`smartTurn={ready:true,error:"",threshold:0.5,model:"smart-turn-v3.2-int8.onnx"}`；`cacheBackend=sqlite/effective=sqlite`、内存/磁盘 0、0 命中；`dictionary={phrases:825,glossary:0,glossaryHash:"none",fuzzyCandidates:824}`；弹窗打开，缓存状态文案含“磁盘累计命中”“语义断句 Smart Turn 已就绪”；日志 `smart-turn ready ... loadMs=612`。证据 `release-1.2.8/verify/win-1.2.8-portable-probe.png(.log)`。
  - 打包结构核对：`resources/smart-turn/models/{smart-turn-v3.2-int8.onnx,config.json,LICENSE}`；`app.asar.unpacked/node_modules/onnxruntime-node/bin/napi-v3` 仅含 `win32/x64`；`sherpa-onnx-node`、`sherpa-onnx-win-x64` 均在；`npm ls --depth=0` 干净。
- 环境注意：
  - 同进程先 `require('sherpa-onnx-node')` 再加载 `onnxruntime-node` 会报 `The operating system cannot run %1`；先 onnxruntime 后 sherpa 正常。真实应用主进程不 require sherpa（子进程加载），不影响运行；e2e 脚本需在顶部先 `require('onnxruntime-node')`。
  - `node_modules/onnxruntime-node` 已装 1.20.1；Linux 交叉构建需 `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` 避免 postinstall 下载 CUDA 包（1.2.8 未重建多平台包）。
- 产物：`release-1.2.8/TV-Atlas-1.2.8-win-x64.exe`，**427,040,301 bytes**，SHA-256 `7A8B6E5C65EFA942259AF557B878DACFABF8306F16DA8D27F7AD801181818E70`（含最后的 v2 读透迁移改动后重建；旧 1.2.0–1.2.7 产物全部保留）。
- 发布：GitHub Release `v1.2.8`（release id `488762872`，tag 指向 `262f849`，tag ref sha `262f849bacd8c88b2f7d3b2e49a7cfce8a6beccb`），资产 `TV-Atlas-1.2.8-win-x64.exe`（asset id `904337900`，`state=uploaded`，427,040,301 bytes，API digest `sha256:7a8b6e5c...818e70` 与本地一致）；下载地址 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.8/TV-Atlas-1.2.8-win-x64.exe>。
- 遗留：
  - 语义断句仅在 280ms 停顿后做一次 220ms 预算的 Smart Turn 预测；若模型加载/推理超时自动回退文本规则，不会阻塞字幕。
  - Smart Turn 模型 int8 11.1MB 使便携包增大 ~8.2MB（418.8MB → 427.0MB）；非 Windows 未重新构建，仍沿用 1.2.0 多平台包（未包含 Smart Turn 资源与字幕引擎）。
  - 旧 v2 缓存只在无术语表时读透迁移；配置了术语表时不复用旧行（避免绕过术语保护），旧行按 TTL/LRU 自然淘汰。
  - 草稿预览/投机/短碎片仍可能发起模型请求（不落盘），完整句仍需等待 Smart Turn/文本判定的最长续接窗口（未完成最长 900ms），延迟与完整度存在权衡，后续可按语言进一步调参。

### 本轮迭代：1.2.7（内置短语包扩充到 825 条，候选上限 600）— 已完成并发布 GitHub Release v1.2.7

- 需求：用户在 1.2.6 后说“好的继续扩充”，把内置短语包从 155 条扩到约 800+ 条并交付新版本，旧版本保留。
- 实现：
  1. `dictionary/phrases.jsonl`：155 → **825 条**（新增 670 条：ja +266 / ko +193 / en +211；最终分布 **ja 327 / ko 244 / en 254**）。新增类别：寒暄/客套/致谢/道歉/指令回应/日常问答/新闻播报套话/天气灾害/YouTube 订阅点赞与结束语/广告前后衔接/体育娱乐反应；均自写整理，不含版权字幕语料，文件头写明 1.2.7 数量分布。
  2. `translation-dictionary.js`：`FUZZY_MAX_CANDIDATES` 240 → **600**（候选池变大后避免长句近似命中被截断；无语言提示的全表近似未命中实测 500 次约 1ms，性能无感）。
  3. `tools/build-dictionary-pack.js`：输出头注释改为通用 `# TV Atlas 内置短语包`（不再写死版本号），`--check` 仍校验重复/非法/语言分布。
  4. `tests/translation-dictionary.test.js`：新增“扩充包抽样”测试（`みなさんこんにちは`→大家好、`それでは始めましょう`→那么开始吧、`수고하셨습니다`→辛苦了、`오늘은 여기까지입니다`→今天就到这里、`thanks for joining us`→感谢收看、`welcome back to the show`→欢迎回到节目；以及长句 1 字差异 `最後までご覧いただきありがとございました` 经 `layer=fuzzy` score≈0.952 命中“感谢您看到最后”）。
  5. 版本升 1.2.7，三平台 artifactName 更新为 `TV-Atlas-1.2.7-*`，`.gitignore` 加 `release-1.2.7/`；1.2.0–1.2.6 目录与产物一律保留。
- 验证：
  - 单测 **47/47 PASS**（原 46 + 新增 1 条扩充包抽样/长句近似测试）。
  - 短语包校验：`entries=825 duplicates=0 invalid=0`，`{ja:327, ko:244, en:254}`；运行时字典统计 `phrases=825, fuzzy=824, glossary=0, invalid=0`。
  - 真实 SenseVoice + LM Studio `hy-mt2-1.8b` e2e（新生成 `pack_ja.wav` / `pack_ko.wav` / `pack_en.wav`，句子全部取自 1.2.7 新增条目）：
    - 日文（3 句）：**最终句全部 `dictionary hit layer=exact`**（`みなさんこんにちは`→大家好、`それでは始めましょう`→那么开始吧、`今日はここまでです`→今天就到这里），最终结果 2003 / 4618 / 6952ms；requests=3 均为 early 草稿预览（ASR 不稳定前缀）调用，未影响最终句。
    - 韩文（3 句）：**最终句全部 `dictionary hit layer=exact`**（`수고하셨습니다`→辛苦了、`오늘은 여기까지입니다`→今天就到这里、`다음 시간에 만나요`→下期见），最终结果 1696 / 4492 / 6967ms；requests=2 均为草稿预览。
    - 英文（4 句）：**final 全命中、requests=0**（`hello everyone`→大家好、`welcome back to the show`→欢迎回到节目、`thanks for joining us`→感谢收看、`see you in the next video`→下个视频见），最终结果 1599 / 3984 / 6153 / 8644ms。
    - 证据摘要：`release-1.2.7/verify/e2e-127-summary.txt`。
  - 便携 exe 干净 profile 探针：exit=0；`version=1.2.7`；SenseVoice + Whisper 双引擎 ready；`previewMode=early`、`cacheBackend=sqlite`、`dictionaryEnabled=true`；`cacheStats.dictionary` = `phrases:825, glossary:0, fuzzyCandidates:824, lastError:""`；弹窗复选框默认勾选，设置页缓存状态显示“短语包 825 条 · 命中 0（精确 0）”；截图与日志 `release-1.2.7/verify/win-1.2.7-portable-probe.png(.log)`。
- 产物：`release-1.2.7/TV-Atlas-1.2.7-win-x64.exe`，418,796,562 bytes，SHA-256 `149F6B70F05C8DA0FDA9623A44E20706780B2B9D87E4A6F2AA5F1BF6C7FD72F7`。
- 发布：GitHub Release `v1.2.7`（release id `487998884`，tag 指向 `54c5981`），资产 `TV-Atlas-1.2.7-win-x64.exe`（asset id `901423886`，`state=uploaded`，418,796,562 bytes）；下载地址 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.7/TV-Atlas-1.2.7-win-x64.exe>。
- 遗留：
  - 近似阈值仍为 0.94（未下调）；草稿预览阶段（early）因 ASR 前缀与包内条目不一致，仍可能调用 LLM 生成短暂草稿字幕，最终句以短语包/缓存为准。
  - 内置包仍以高频套话为主，新闻正文长句走 LLM；术语表默认无内置文件。
  - 未构建 Linux/macOS 1.2.7（1.2.0 多平台包保持现状）。

### 1.2.6（内置短语包 / 术语表 / 短句近似匹配，翻译链路本地优先）— 已完成并发布 GitHub Release v1.2.6

- 需求：用户在 1.2.5 之后问“能不能通过现有开源的一些翻译字典技术提高翻译效率”。调研结论（详细表格见 `docs/wiki/02-technology-options.md` 第 6 节）：
  - **采用**：自制精确短语包（只读内置 JSONL + 用户可放 `<dataDir>/dictionary/*.jsonl`）、术语表 Glossaries 占位符保护、短句规范化近似匹配（TM 思路的最小化实现）、短语包构建/校验工具。
  - **借鉴但不集成代码**：OmegaT（GPLv3）翻译记忆、Translate Toolkit（GPL）PO/TMX 格式思路。
  - **不作为运行时方案**：CC-CEDICT（CC BY-SA 3.0）、JMdict（CC BY-SA 4.0）逐词查表——直译词序不可用，且打包需署名/同方式共享；Apertium（GPL）、Moses/Argos（LGPL/模型各异）会替换现有流式链路，成本高收益低。
  - **不做**：语义/模糊向量缓存（误命中风险）、按媒体文件缓存（Transub-Player 风格）、打包任何有版权字幕语料。
- 实现：
  1. `translation-dictionary.js`：`normalizeDictionarySource`（NFKC + 小写 + 去空白/标点）、`collapseRepeats`（只折叠连续重复的假名/谚文字符，规避 ASR 叠字）、`editDistance`/`similarity`、`parsePackJsonl`、`createTranslationDictionary({dataDir,getConfig,log,builtinPackPath,builtinGlossaryPath,userDictionaryDir})` → `lookup/protect/stats/reload/resetStats`。
  2. 查找顺序：`lang|normalized` 精确 → 全表唯一源（ASR 语言判错也命中）→ 多候选按 `lang`/`any` 收敛，仍歧义直接 miss → **重复音折叠后再精确匹配**（`시청해해주셔서…` → `시청해주셔서…`）→ 短句近似（规范化后 ≤24 字符、长度差 ≤2、候选上限 240、相似度 ≥0.94）；长句永不做模糊。
  3. 术语表：`protect(text)` 按词条长度降序替换为 `⟦G1⟧…`，翻译返回后 `restore` 还原（容忍大小写与空格变体），命中计入 `hits.glossary`。
  4. 序列：**短语包/术语表 → 现有 KV 缓存 → LLM 流式翻译**；partial（草稿/分句）、speculative、final 三处均先查字典，命中即本地返回，不再发请求；命中写日志 `translate partial|final dictionary hit layer=exact|fuzzy chars=… matched="…"`。
  5. 内置包 `dictionary/phrases.jsonl`：155 条自写高频口语/播报套话（ja 61 / ko 51 / en 43），文件头声明 MIT 自整理、不含版权字幕语料；`package.json build.files` 加入 `translation-dictionary.js` 与 `dictionary/**/*`，确保随 asar 打包。
  6. `tools/build-dictionary-pack.js`：`--in <tsv|jsonl> --out <jsonl>` 构建（去重/校验/按语言统计/写头注释）、`--check <jsonl>` 校验（重复/非法行/语言分布，异常 exit 1）。
  7. 设置 UI：字幕设置弹窗新增“内置短语包 / 术语表（命中即本地返回，不调用翻译模型）”复选框（`dictionaryEnabled`，默认开）；缓存状态追加“短语包 N 条 · 命中 X（精确 A / 近似 B）· 术语 N 条”。
  8. 版本升 1.2.6，产物输出到 `release-1.2.6/`，1.2.0–1.2.5 目录与文件一律保留。
- 验证：
  - 单测 **46/46 PASS**（新增 `tests/translation-dictionary.test.js` 12 条 + 调度测试 1 条字典开关；覆盖归一化、编辑距离、内置包命中、语言判错唯一命中、跨语言歧义跳过、折叠重复音命中、短句近似/长句禁用、用户包覆盖内置、关闭开关、术语占位符保护与还原、非法行计数、命中统计）。
  - 短语包校验：`entries=155 duplicates=0 invalid=0`，`{ja:61, ko:51, en:43}`。
  - 真实 SenseVoice + LM Studio `hy-mt2-1.8b` e2e（`%TEMP%\tv-translate-bench\e2e-125.js`，100ms 切片）：
    - 日文 `dict_ja.wav`：**requests=0**，三句全部 `translate final dictionary hit layer=exact`，最终结果 1340 / 3767 / 6978ms（1.2.5 同音频首条译文 4485ms），译文 `你好` / `谢谢大家` / `感谢收看`。
    - 韩语 `dict_ko.wav`：首条译文 1273ms（草稿命中 `안녕하세요`）、最终 1500 / 3436 / 6878ms，**requests=1**（仅一个被丢弃的前缀请求），第三句 ASR 输出 `시청해 해주 셔서 감사 합니다.` 经折叠重复音命中 `시청해 주셔서 감사합니다` → `感谢收看`。
    - 波动提示：韩语另一轮 ASR 把第三句截成 `시청해 해주 감사.`（与包内文本差异过大）→ 走 LLM，2 次请求、译文仍可读。精确命中率受 ASR 稳定性限制，属预期。
  - 便携 exe / win-unpacked 干净 profile 探针：exit=0；`version=1.2.6`；SenseVoice + Whisper 双引擎 ready；`previewMode=early`、`cacheBackend=sqlite`、`dictionaryEnabled=true`；`cacheStats.dictionary` = `phrases:155, glossary:0, fuzzyCandidates:154, lastError:""`（说明 asar 内短语包加载成功）；弹窗内复选框存在且默认勾选，标签“内置短语包 / 术语表（命中即本地返回，不调用翻译模型）”；截图 `release-1.2.6/verify/win-1.2.6-portable-probe.png`、`win-1.2.6-unpacked-probe.png` 与同名 `.log`。
- 产物：`release-1.2.6/TV-Atlas-1.2.6-win-x64.exe`，418,788,471 bytes，SHA-256 `0AC03649E23A2BCC4CFD369C7D06A6437EF26CEA397D2AA5464E2752DC2D77E9`。- 提交：GitHub `main` = `1056cb3c0399bd0957329d22e02990b6410e41d5`（`feat: 1.2.6 built-in phrase pack, glossary and fuzzy short-line matching`）；临时 deploy key 已删除（仓库 keys=0）。
- 发布：GitHub Release `v1.2.6`（release id `487915766`，tag 指向 `f1482be`），资产 `TV-Atlas-1.2.6-win-x64.exe`（asset id `901184585`，`state=uploaded`，418,788,471 bytes）；下载地址 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.6/TV-Atlas-1.2.6-win-x64.exe>。
- 遗留：
  - 内置包目前只覆盖“寒暄/开场/结束/致谢”类套话，正式新闻长句仍走 LLM；扩充需人工整理，禁止抓字幕。
  - 术语表默认无内置文件，需用户自行放 `dictionary/glossary.jsonl` 或 `<dataDir>/dictionary/*glossary*.jsonl`。
  - 近似阈值 0.94 对 1 字差异的 14 字以内短句会漏（`13/14=0.929`）；当前用重复音折叠补这一类，未下调阈值以免长句误命中。
  - 未构建 Linux/macOS 1.2.6（1.2.0 多平台包保持现状）；未发布 1.2.3/1.2.4/1.2.5 的 tag/Release（保持本地测试构建）。

### 本轮迭代：1.2.5（无标点语言延迟优化：尽早草稿预览 / 句末投机翻译，Windows 本地测试构建）— 已完成

- 背景：用户反馈 1.2.4 字幕翻译仍有延迟。读取真实 `subtitle.log` 最近 2 分钟 23 个 utterance：12 个达到 3.4s 上限，`translate partial ok` 0 次；主要收看的韩语/日语连续语音几乎无标点，1.2.3 的“完整分句才预览”不触发，导致字幕约 3.5–4s 才更新。
- 实际实现：
  1. **尽早草稿预览**：新增 `previewMode`（默认 `early`，可选 `clause`；旧配置缺省归为 `early`，非法值回退 `early`）。`previewTranslationSourceFor(text, config)` 先取闭合分句（`draft:false`，保持 1.2.4 行为）；无闭合分句时，`early` 模式对 CJK 单位 ≥4 的无标点稳定前缀返回草稿 `{source, draft:true}`，英文等拉丁前缀不做早期草稿（A/B 发现英文半句会诱导模型乱猜）。每个 utterance **最多一个早期草稿**，避免长句期间反复重译闪烁；闭合分句仍可正常升级。部分翻译事件 payload 增加 `provisional: Boolean(isDraft)`，日志 `translate partial ok mode=draft|clause` / `translate partial cache hit mode=...` / `translate partial failed mode=...`；草稿译文同样写入现有 SQLite/Redis KV 缓存。设置 UI 在“源语言”后新增“预览翻译”下拉（`#subtitlePreviewMode`：尽早预览 / 完整分句）。
  2. **动态收句 A/B 结论（与初始计划不同）**：曾把 `REALTIME_VAD.maxUtteranceMs` 3400→2800 实测，日文首条译文虽变快，但长句从中间截断导致后半句丢失“50円の学校販売の”上下文，译文变成“如果不带的话，需要支付五十日元作为学校费用。”+“买我的面包。”，质量明显差于基线且请求数升至 11。最终**保留 `maxUtteranceMs=3400` 安全上限**，将 `EARLY_FINALIZE_MIN_SILENCE_MS` 由 224 调至 **256ms**（避免异步翻译负载下 224ms 边界竞争把日文“うちの中学は弁当制で。”误切、后续长句再被上限切坏）；`silenceEndMs=280`、`partialIntervalMs=280`、`TAIL_OVERLAP_FRAMES=5` 不变。
  3. **句末投机翻译**：`finishUtterance` 的 SenseVoice 分支在 `abortPartialTranslation(utt)` 后、发起最终 ASR decode 前调用 `startSpeculativeTranslation(utt)`；候选为 `lastHypothesis || committedText`，需满足 `isUsefulPreviewSource`、非中文直通、非音乐。使用 `translateStreamWithQwen(candidate, ..., 15000, {signal})` 并行请求；若 `partialDone` 且已有译文与候选规范化匹配则直接复用该译文作为 speculative。`finalizeUtteranceTextAsync` 在最终缓存 miss 后比较 `normalizeComparableSource(speculative.source) === normalizeComparableSource(finalText)`：一致则等待 speculative，经 `canReuseSpeculativeTranslation` 验证后复用、写最终缓存、更新 `previousPair`，日志 `translate final speculative reused total=...`；不一致/失败则 `cleanupSpeculativeTranslation` abort 并走常规最终翻译/部分复用。`finishUtteranceResult`、`discardUtterance`、`finishMusicUtterance`、`abortAllTranslations` 均清理 speculative；`createUtterance` 新增 `partialDraft` / `speculative` 字段。日志新增 `translate speculative ok/failed`。
  4. 版本号升到 1.2.5，输出 `release-1.2.5/`，1.2.4 及旧产物保留不动；同步 Handoff / README / wiki 01–05，新增 `docs/wiki/releases/v1.2.5.md`；构建 Windows 便携包并做干净 profile 探针，提交推送 GitHub `main`。
- 验证结果：
  - 单测 `node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js`：**33/33 PASS**（原 29 + 新增 4 条：early/clause 预览门控与 `isUsefulEarlyDraftSource`、投机复用匹配、`previewMode` 默认/sanitize/旧配置回退、`REALTIME_VAD` 参数；提前收句门槛测试改为 256ms：224 false / 256 true）。
  - 音乐/语音集成回归：**7/7 PASS**（纯音乐 0 翻译、中文直通、带 BGM 人声正常、Whisper 正常）。
  - 真实 SenseVoice + 本机 LM Studio `hy-mt2-1.8b` e2e（`%TEMP%\tv-translate-bench\e2e-125.js`，100ms 切片送 PCM，分别对比 1.2.4 基线）：
    - 日文 `test_wavs_ja.wav`（7.2s）：首条译文 **1690ms**（1.2.4 基线 4485ms，**-2795ms / -62%**）；最终结果 **4383 / 7054ms**（基线 4628 / 7205ms）；请求 4 次 = 2 个 draft（`うちの中学`→“我们中学”、`五十円の`→“五十日元。”）+ 2 个 speculative 全部复用（日志 `translate final speculative reused`）；最终译文 `我们中学实行便当制度，如果无法携带便当的话。` / `购买售价50日元的学校出售的面包。`，与基线语义一致。
    - 韩语 `ko_live.wav`（Edge-TTS 生成 7.8s 连续新闻语音）：首条译文 **1374ms**（1.2.4 基线 4000ms，**-2626ms / -66%**）；最终结果 **4071 / 7787 / 7834ms**（基线 4105 / 7847 / 7898ms）；请求 6 次 = 2 个 draft（“你好啊。”、“这次的消息是。”）+ 2 个 speculative（最终 ASR 文本多出 `겹습니다` / `함께 살펴 보시` 致取消未复用）+ 2 个最终译文；最终译文与基线相同：`大家好，今天我给大家带来一些新的消息。` / `这次的消息内容真的非常令人惊讶，让我们一起看看吧。` + 极小噪声行 `去交。`。
    - `clause` 模式回归（日文）：请求 2 次、无 draft、最终 4399 / 7093ms，与 1.2.4 行为一致；英文回归：不再产生英文早草稿，最终译文 `部落首领召唤了那个男孩。` / `并给了他50枚金币。`，仅 speculative 因假设与最终文本不一致多 1–2 个并行请求，结果正常。
  - 便携 exe 干净 profile 探针：exit=0；`version=1.2.5`；双引擎 ready；默认 `previewMode=early`、`cacheBackend=sqlite`；`#subtitlePreviewMode` 存在，选项 `["early","clause"]`，默认选中 `early`；弹窗截图正常；证据 `release-1.2.5/verify/win-1.2.5-portable-probe.{png,png.log}`。
- 产物：`release-1.2.5/TV-Atlas-1.2.5-win-x64.exe`，418,780,247 bytes，SHA-256 `2A43EDDE8D67DFFCE6DE9E2220FDF8D364498EC2BF1DCA1F3C94E37C21547003`；1.2.4 及更早旧产物均未改动。
- 状态：本地 Windows 测试构建完成并验证；源码随本轮文档提交推送 GitHub `main`，尚未创建 1.2.5 tag/Release，未构建 Linux/macOS 1.2.5。遗留：韩语/英文 speculative 复用率低于日语（最终文本与最后假设不一致时取消）；后续可评估累计短语包/术语表预热与草稿样式区分。

### 本轮迭代：1.2.4（持久化类 Redis KV 翻译缓存，Windows 本地测试构建）— 已完成

- 背景：用户澄清想要的是“类似 Redis 的 KV 缓存”（持久化、重启后仍命中、可跨采集会话复用），而不是 LLM 服务端 KV cache；1.2.3 只有进程内 512 条 LRU，重启即丢。调研结论：Transub-Player 仅按媒体落盘翻译文件、无 Redis/SQLite，仓库无开源许可证，只能借鉴思路；桌面端最合适的是 Electron 45 内置 `node:sqlite`（本机实测 Electron 45.8.0 / Node 24.24.0 / SQLite 3.54.1，`node:sqlite` 可直接加载，零额外原生依赖）做持久化 KV，Redis 作为可选共享后端。
- 目标：
  1. 新增独立 `translation-cache-store.js`：内存 LRU 512（前端热缓存）+ SQLite 持久化 KV（`<dataDir>/translation-cache.sqlite`，WAL、事务化、`translation_cache` 表；key 含 `targetLang` 与 `promptVersion`，不再仅 `baseUrl|model|原文`），支持 TTL（默认 30 天）、最大条数（默认 50,000）与最大文件体积（默认 50MB）LRU 清理；只缓存成功非空译文。
  2. 缓存配置：新增 `cacheBackend`（`sqlite` 默认 / `memory` 仅内存不落盘 / `redis` 共享，Redis 不可用时自动回退内存+SQLite）与 `redisUrl`（仅 redis/rediss，校验后保存，不写日志）；部分/最终翻译读取走内存→Redis→SQLite，写入走内存并落盘/写 Redis；`resetSession` 不清空持久化缓存；模型/地址/目标语言/提示词版本变化自然换 key。
  3. 设置 UI：字幕设置弹窗新增翻译缓存模式、Redis 地址、缓存状态与“清空翻译缓存”按钮；IPC `subtitle:cache-stats` / `subtitle:cache-clear`；preload 暴露 `subtitleCacheStats` / `subtitleClearCache`。
  4. `maybeStartPartialTranslation` / `finalizeUtteranceText` 适配异步缓存查询，带过期/会话切换校验避免旧查询回写；最终翻译加 `finalTranslationStarted` 防重复启动；`stop()` 关闭 SQLite/Redis 连接。
  5. 版本号升到 1.2.4，输出 `release-1.2.4/`，1.2.3 及其他旧产物保持不变。
- 验证计划：新增缓存 store 单测（持久化重启命中、key 维度、TTL/LRU 清理、损坏/无 sqlite 回退、清空、Redis 不可用回退可用 fake client）；原 18 条单测回归；集成/真实 e2e（重启后同内容 0 请求、清空后重新请求、模型切换不命中）；构建 1.2.4 Windows 便携包并做干净 profile 探针；更新文档、迭代记录并推送 GitHub。
- 完成情况：
  - 新增 `translation-cache-store.js`：`createTranslationCache`（内存 LRU 512）+ `createSqliteStore`（`node:sqlite`，WAL、`synchronous=NORMAL`、`busy_timeout=3000`，`translation_cache` 表，`key` 主键 + `source_norm` 防碰撞 + `created_at/last_hit_at/hit_count`；默认 TTL 30 天、最多 50,000 条、文件+WAL+SHM 50MB；每 64 次写入维护；损坏库及 `-wal`/`-shm` 改名为 `.corrupt-<ts>` 保留不删；`node:sqlite` 不可用自动回退内存）+ `createRedisStore`（`ioredis@6.2.0`，前缀 `tvatlas:tr:v1:` + sha256(key)，`EX` TTL，180ms 命令超时；失败后 30 秒内跳过并回退内存+SQLite）+ `createTranslationCacheManager`（lookup：memory → Redis → SQLite；Redis 模式写入 Redis 同时写本地 SQLite 兜底；`clear()` 清内存/SQLite/Redis 并重置统计；`stats()` 返回后端、有效后端、条目数、文件大小、Redis 状态、命中/未命中）。
  - `subtitle.js`：缓存 key 升级为 `v2|zh-Hans|p1|baseUrl(去尾斜杠)|model|normalizeComparableSource(text)`；配置新增 `cacheBackend: 'sqlite'`（`sqlite|memory|redis`）与 `redisUrl: ''`（校验仅 `redis:`/`rediss:`，不写日志）；部分/最终翻译改异步查缓存并做会话/epoch 过期校验；`finalTranslationStarted` 防重复启动；`resetSession` 不清缓存；`stop()` 关闭 store；导出 `getCacheStats` / `clearTranslationCache`。
  - `main.js` / `preload.js`：新增 `subtitle:cache-stats` / `subtitle:cache-clear` IPC 与 `subtitleCacheStats()` / `subtitleClearCache()` 桥接。
  - `renderer/index.html` / `styles.css` / `app.js`：字幕设置新增“翻译缓存”模式选择（SQLite 本地持久化 / 仅内存 / Redis 共享）、Redis 地址输入、缓存状态（后端、条目数、文件大小、Redis 连接、命中/未命中统计）与“清空翻译缓存”按钮。
  - `package.json` / `package-lock.json`：新增依赖 `ioredis@6.2.0`，版本升 1.2.4，三平台 `artifactName` 改 `TV-Atlas-1.2.4-*`；`build.files` 加入 `translation-cache-store.js`；`.gitignore` 加 `release-1.2.4/`。
  - 测试：单测 `node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js` **29/29 PASS**（原 18 条回归 + 新增 11 条：v2 key、SQLite 持久化/重启命中、source_norm 碰撞保护、memory 不落盘、SQLite 不可用回退、TTL/LRU/maxBytes、损坏文件及 sidecar 备份恢复、清空、Redis 共享命中/清空、Redis 失败回退 SQLite、ioredis 可加载）。
  - Electron 45.8.0 / Node 24.24.0 运行时验证：`node:sqlite` 持久化后重开命中 `layer=sqlite`；`ioredis` 可加载；真实 `ioredis` 连接关闭端口时首次 miss 127ms 内回退，落盘 SQLite 成功，清空后文件从 69,856 bytes 收缩到 49,152 bytes。
  - 真实 SenseVoice + 本机 LM Studio `hy-mt2-1.8b` e2e（`%TEMP%\tv-translate-bench\e2e-cache-124.js`）：首轮 2 次翻译请求（`writes=2`、`misses=2`、SQLite 2 条）；**重启新引擎实例再播同一 wav：翻译请求 0 次，`hits.sqlite=2`，两句均以 `layer=sqlite` 命中并输出相同译文**；`clearTranslationCache()` 返回 `{sqliteRemoved:2, redisRemoved:0}`，清空后条目为 0。
  - 便携 exe 干净 profile 探针：exit=0；`version=1.2.4`；双引擎 ready；默认 `cacheBackend=sqlite`、`redisUrl=""`；字幕弹窗缓存三选项/Redis 输入/状态/清空按钮均渲染正常，状态文本 `SQLite 本地持久化 · 内存 0 条 · 磁盘 0 条...`；再次探针调用 `subtitleClearCache()` 与点击清空按钮均成功、结果显示“已清空翻译缓存”；证据 `release-1.2.4/verify/win-1.2.4-portable-probe.{png,log}`。
- 产物：`release-1.2.4/TV-Atlas-1.2.4-win-x64.exe`，418,778,011 bytes，SHA-256 `84C2B8E50104BAD53C5EA9CB5F90570772EA29697021CB017B5B6F3E73155A0E`；1.2.3 及更早旧产物均未改动。
- 状态：本地 Windows 测试构建完成并验证；源码随本轮文档提交推送 GitHub `main`，尚未创建 1.2.4 tag/Release，未构建 Linux/macOS 1.2.4。持久化缓存为本地文件 `<dataDir>/translation-cache.sqlite`，含识别原文与译文，可在设置里清空或切换“仅内存”。

### 本轮迭代：1.2.3（句末提前收句 + 完整分句翻译 + 翻译缓存，Windows 本地测试构建）— 已完成

- 目标：落实 1.2.2 后分析出的两项优先优化（句末提前收句、完整分句翻译），并增加翻译结果缓存，避免相同内容重复请求翻译接口。
- 实际实现：
  1. **句末提前收句**：实时 VAD `silenceEndMs` 340→280ms、`partialIntervalMs` 360→280ms；SenseVoice 部分结果在已有静音 ≥224ms（7 帧）且稳定前缀或当前部分文本以句末标点 `.!?。！？…` 结束时，`handleSensePartial` 立即调用 `finishUtterance` 发起最终解码，不再等满静音阈值（日志 `sense early finalize`）。早期尝试 64ms / 无静音门槛会误切，已收紧为 224ms 静音门槛。
  2. **完整分句翻译**：新增 `extractCompleteClauseSource` / `previewTranslationSource`；部分翻译只取稳定前缀中已经闭合的分句（逗号/分号/冒号/句内句末标点），不发送末尾未闭合半句；因为 SenseVoice 会给每个部分结果自动补句末标点，**位于整个 committedText 末尾的句末标点不作为部分翻译分句边界**（交给最终翻译/提前收句处理）；无标点长句仅在 ≥12 英文/数字词或 ≥24 CJK 单位时兜底整段预览翻译。修复 LocalAgreement 两个相同 partial 的尾部自动句号滞留在 `committedText`、阻止前缀继续增长的问题。
  3. **翻译结果缓存（LRU）**：新增 `createTranslationCache`（默认上限 512 条）/ `translationCacheKey`（`baseUrl + model + 归一化原文`，忽略大小写/标点/空白）；部分完成、最终完成译文写入缓存，部分/最终命中直接复用（0 次上游请求、日志 `translate partial cache hit` / `translate final cache hit`）。说明：真正的 LLM KV cache 由 LM Studio/llama.cpp 服务端管理，OpenAI 兼容接口无法直接读写；应用层结果缓存等价实现“同样内容不二次翻译”，并保持系统提示词稳定前缀便于服务端复用 KV。
  4. 版本号升到 1.2.3，输出到 `release-1.2.3/`；1.2.2 及其他旧产物保持不变。
- 验证：
  - 单测 `node --test tests/music-classification.test.js tests/translation-scheduling.test.js`：**18/18 PASS**（新增分句提取、分句预览门控、句末标点判定、提前收句门槛、LRU 缓存 5 条）。
  - 真实 SenseVoice + `hy-mt2-1.8b` 英文 e2e：翻译请求 **2 次**（1.2.2 同一测试桩 7 次）；不再出现 “部落 / 部落首领呼吁” 半句错译，最终译文 `部落首领召唤了那个男孩。` / `并给了他50枚金币。`；第二次句末 `sense early finalize silence=256ms total=2848ms`，最终结果较 1.2.2 基线约提前 78ms（时序有 LM Studio 抖动，按日志为准）。
  - 日文 e2e：请求 **3 次**（1.2.2 为 5 次）；首句 `sense early finalize silence=224ms total=1920ms`；无短碎片部分翻译请求。
  - 缓存两轮 e2e（同一会话播放两遍英文 wav）：首轮 2 次请求；次轮第一句文本一致命中 `translate final cache hit`（0 请求），第二句因 ASR 识别差异（`code` vs `gold`）未命中并正常请求 1 次；`LOG_HAS_CACHE_HIT=true`。
  - 音乐/语音集成回归（SenseVoice + Whisper + mock 翻译）：7/7 PASS（纯音乐 0 请求、中文直通 0 请求、带 BGM 人声正常、Whisper 正常）。
  - 便携 exe 干净 profile 探针：exit=0；`version=1.2.3`；双引擎 ready；默认配置干净；证据 `release-1.2.3/verify/win-1.2.3-portable-probe.{png,log}`。
- 产物：`release-1.2.3/TV-Atlas-1.2.3-win-x64.exe`，418,621,695 bytes，SHA-256 `61E9B5894ECD646A2A75A72B8DF2ECD592A04CF91F3A374E737E203F431A1DDB`；1.2.2 / 1.2.1 / 1.2.0 / 1.1.3 旧产物未改动。
- 状态：本地 Windows 测试构建完成并验证；源码随本轮文档提交推送 GitHub `main`，尚未创建 1.2.3 tag/Release，未构建 Linux/macOS 1.2.3。

### 本轮迭代：1.2.2（hy-mt2 翻译调度优化，Windows 本地测试构建）— 已完成

- 背景：用户实际使用本机 LM Studio + `hy-mt2-1.8b`；实测正常请求首字约 20–66ms、整句约 90–130ms，但偶发约 700ms 首字/中途停顿；7.15s 英文样例触发约 10 次翻译请求；半句重译多、译文上屏比原文晚约 0.5s。
- 计划改动：
  1. 部分翻译请求合并/门控：英文按新增词数、CJK 至少 4 字符；首版阈值保持；CJK 非中文短碎片（2–3 字）不翻译；后续新增不足门槛时跳过，始终翻译最新稳定前缀。
  2. 处理本机流式偶发卡顿：旧部分翻译已出内容后，若更新的稳定前缀达到门槛，直接取消旧请求并翻译最新前缀，不等旧流结束。
  3. 句末复用：最终文本与已完成的稳定前缀译文规范化后一致时直接复用，不再重译。
  4. 去重：消除部分翻译流式结束时的重复 `subtitle-translation` 事件。
  5. 噪声清理：最终识别丢弃的临时噪声行发 discard 事件，由渲染层移除“翻译中…”残影。
  6. 翻译请求兼容：发送 `chat_template_kwargs: { enable_thinking: false }`（对 hy-mt2 无影响，兼容 Qwen4 等思考模型）。
  7. 版本号升到 1.2.2，输出到 `release-1.2.2/`；1.2.1 与 1.2.0 产物保持不变。
- 验证计划：新增翻译调度单测；真实 SenseVoice + hy-mt2 端到端（7.15s 英文、7.2s 日文）；原有音乐单测与真实模型音乐/语音集成回归；1.2.2 便携 exe 干净 profile 探针。
- 完成情况：全部实施并验证；单测 13/13；英文 e2e 请求 10→7、注入 1000ms 卡顿 supersede 生效、日文 5 次请求、音乐集成 7 项 PASS、便携 exe 探针 exit=0 / version=1.2.2 / 双引擎 ready；产物 `release-1.2.2/TV-Atlas-1.2.2-win-x64.exe`（418,619,203 bytes，SHA-256 `B699B4E1BD42BCC80F41949F948A1E4196E14FBD7EB115119A80C26ACECAB095`）；详见 `docs/wiki/releases/v1.2.2.md` 与 `docs/wiki/05-iteration-log.md`。
- 状态：已完成本地 Windows 测试构建并验证；源码已推送 GitHub `main`，并已发布 GitHub Release `v1.2.2`（Windows x64 测试包，release id `487399501`，asset id `899365663`，`state=uploaded`，size 418,619,203）；1.2.1 未发 Release；内网 Gitea 仓库已按用户要求删除释放空间；未构建 Linux/macOS 1.2.2。

## 1. 项目与仓库

- 项目目录：`D:\code\omarchy\tv-atlas-win`（Electron 桌面端 + 共享 Web 宿主，上游 `dincercelik/omarchy-tv-atlas`，MIT）。
- 公开发布：<https://github.com/fuermos/tv-atlas-extended>（唯一远端；内网 Gitea 镜像已于 2026-12-18 删除释放空间，不写入仓库地址/凭据）。
- 发布标签：`v1.1.3`（历史多平台）、`v1.2.0`（低延迟实时字幕 + 四平台桌面包：Windows x64、Linux x64、macOS x64、macOS arm64）、`v1.2.2`（hy-mt2 翻译调度优化，Windows x64 测试包）；**1.2.1**（纯音乐识别）、**1.2.3**（句末提前收句 + 完整分句翻译 + 翻译缓存）、**1.2.4**（持久化类 Redis KV 翻译缓存）与 **1.2.5**（尽早草稿预览 + 句末投机翻译）源码在 GitHub `main`，当前仅有本地 Windows x64 测试构建，尚未创建 tag/Release。
- 版本策略：旧版本产物与 1.1.3 四个平台包、1.2.0 四个平台包、1.2.2 Windows 测试包保留在 `dist/`、`release-dist/`、`release-1.2.0/`、`release-1.2.2/` 与旧 Release，**不要删除或覆盖**；新版本使用新文件名与新输出目录（1.2.1 → `release-1.2.1/`，1.2.2 → `release-1.2.2/`，1.2.3 → `release-1.2.3/`，1.2.4 → `release-1.2.4/`，1.2.5 → `release-1.2.5/`，均已加入 `.gitignore`）。

## 2. 版本记录

### 1.2.5（2026-12-18，Windows 本地测试构建）

- 需求：用户反馈 1.2.4 韩语/日语无标点连续语音翻译仍有明显延迟；要求尽早出预览、减少等待，并实测验证。
- 排查：1.2.4 日志 23 个 utterance 中 12 个触达 3.4s 上限，`translate partial ok` 0 次；无标点语言不触发“完整分句”预览，首条译文约 3.5–4s 才出现。
- 实现：`previewMode`（默认 `early` / 可选 `clause`）与 `previewTranslationSourceFor` / `isUsefulEarlyDraftSource`——闭合分句优先，CJK ≥4 单位的无标点稳定前缀发一次早期草稿（每 utterance 最多一次，英文不早草稿），事件带 `provisional`，草稿写缓存；`EARLY_FINALIZE_MIN_SILENCE_MS=256`、保留 `maxUtteranceMs=3400`（实测 2800 截断长句丢上下文被否决）；句末 `startSpeculativeTranslation` 与 ASR 最终解码并行，`canReuseSpeculativeTranslation` 匹配则复用（`translate final speculative reused`），不一致/失败清理取消；设置弹窗新增“预览翻译”。
- 验证：单测 33/33；音乐/语音集成 7/7；真实 SenseVoice + `hy-mt2-1.8b` e2e：日文首译文 4485→1690ms（-62%）、最终 4383/7054ms、4 请求（2 draft + 2 speculative 全复用）；韩语首译文 4000→1374ms（-66%）、最终 4071/7787/7834ms、6 请求（2 draft + 2 speculative 未复用 + 2 最终），最终译文与 1.2.4 一致；`clause` 与英文回归正常；便携 exe 探针 exit=0 / `version=1.2.5` / 双引擎 ready / 默认 `previewMode=early` / 预览下拉选项 `early,clause`。
- 产物：`release-1.2.5/TV-Atlas-1.2.5-win-x64.exe`，418,780,247 bytes，SHA-256 `2A43EDDE8D67DFFCE6DE9E2220FDF8D364498EC2BF1DCA1F3C94E37C21547003`；旧产物未改动。
- 文档：`docs/wiki/releases/v1.2.5.md`、`docs/wiki/05-iteration-log.md`、01/02/03/04/wiki README、README、HANDOFF 已同步。

### 1.2.4（2026-12-18，Windows 本地测试构建）

- 需求：用户澄清要的是“类似 Redis 的 KV 缓存”（持久化、重启后仍命中、跨采集会话复用），而非 LLM 服务端 KV cache；并让先调研 `dlsandy/Transub-Player` 与 GitHub 现有方案后迭代。
- 调研：Transub-Player 无许可证声明（不复制代码），采用按媒体路径哈希的磁盘 TSV 缓存，不能跨视频复用；GitHub 相关项目多用 SQLite WAL/IndexedDB 持久化 + LRU（如 real-time-translator、LST、subtitle-translator、llm-cache-proxy）；GPTCache 语义缓存过重且字幕有误命中风险。Electron 45 内置 Node 24 + SQLite 3.54，`node:sqlite` 可直接用，无需原生重编译。
- 实现：新增 `translation-cache-store.js`（内存 LRU 512 + SQLite 持久化 KV + 可选 Redis 后端；默认 TTL 30 天 / 5 万条 / 50MB，损坏文件改名保留；Redis 不可用自动回退本地）；`subtitle.js` key 升级 v2（含目标语言与提示词版本）、异步缓存查询与防过期校验、配置项 `cacheBackend` / `redisUrl`；`main.js` / `preload.js` IPC；字幕设置新增缓存模式、Redis 地址、缓存状态、清空按钮；依赖新增 `ioredis@6.2.0`；版本/产物名升 1.2.4。
- 验证：单测 29/29；Electron 45 内置 Node 验证 SQLite 重启命中与 ioredis 可加载；真实 SenseVoice + hy-mt2 e2e 首轮 2 次请求、重启新实例同音频 0 请求且 2 条 SQLite 命中，清空移除 2 条；真实 ioredis 不可达时 127ms 回退 SQLite；便携 exe 探针 exit=0 / `version=1.2.4` / 双引擎 ready / 默认配置 sqlite+空 Redis / 缓存 UI 与清空按钮正常。
- 产物：`release-1.2.4/TV-Atlas-1.2.4-win-x64.exe`，418,778,011 bytes，SHA-256 `84C2B8E50104BAD53C5EA9CB5F90570772EA29697021CB017B5B6F3E73155A0E`；1.2.3 及更早旧产物未改动。
- 文档：`docs/wiki/releases/v1.2.4.md`、`docs/wiki/05-iteration-log.md`、01/02/03/04/wiki README、README、THIRD_PARTY_NOTICES 已同步。

### 1.2.3（2026-12-18，Windows 本地测试构建）

- 需求：延续 1.2.2 优化（句末提前收句、完整分句翻译），并增加翻译缓存避免相同内容重复请求。
- 实现：`subtitle.js` 新增 `extractCompleteClauseSource` / `previewTranslationSource` / `endsWithSentencePunctuation` / `shouldEarlyFinalizePartial` / `createTranslationCache` / `translationCacheKey`；实时 VAD 280ms 静音 / 280ms 部分间隔；早期收句 224ms 静音门槛；部分翻译只发闭合分句（末尾自动句号不当作分句边界）；LRU 512 条翻译结果缓存；LocalAgreement 清理相同 partial 滞留的尾部句号。
- 验证：单测 18/18；真实 hy-mt2 英文请求 7→2、日文 5→3；缓存两轮 e2e 命中 `translate final cache hit`；音乐/语音 7/7 PASS；便携 exe 探针 exit=0 / `version=1.2.3` / 双引擎 ready / 默认配置干净。
- 产物：`release-1.2.3/TV-Atlas-1.2.3-win-x64.exe`，418,621,695 bytes，SHA-256 `61E9B5894ECD646A2A75A72B8DF2ECD592A04CF91F3A374E737E203F431A1DDB`；旧产物未改动。
- 文档：`docs/wiki/releases/v1.2.3.md`、`docs/wiki/05-iteration-log.md`、01/02/03/04/wiki README、README 已同步。

### 1.2.2（2026-12-18，Windows 本地测试构建，已发布 GitHub Release v1.2.2）

- 需求：用户实际使用本机 LM Studio + `hy-mt2-1.8b`，反馈翻译改善不明显；要求测试后继续优化，并约定每轮写 HANDOFF、更新项目文档与迭代记录。
- 排查：hy-mt2 正常请求 20–66ms 首字 / 90–130ms 整句，但 LM Studio 偶发 700–900ms 首字或流尾停顿；7.15s 英文端到端约 10 次翻译请求；提示词对比无明显收益，本轮不改提示词/模型。
- 实现：
  - `subtitle.js` 新增 `countPreviewUnits` / `isUsefulPreviewSource` / `hasUsefulPartialIncrement` / `normalizeComparableSource` / `canReusePartialTranslation`；英文首发 ≥2 词（或 ≥8 字符），CJK 首发 ≥4 单位；后续增量 ≥2 英文/数字词或 ≥3 CJK 单位，单长词例外已收紧取消；`partialFailedSource` 防同一失败前缀重试风暴。
  - 旧部分请求在途且已有可见译文（`partialTranslation` 非空）、新前缀达标且旧请求启动 ≥120ms → `abort` 旧请求并发起最新前缀（`translate partial supersede`）；旧 `.then`/`.catch`/`.finally` 做 controller 身份校验，防止清掉/覆盖新请求。
  - `lastEmittedTranslation` 消除 onDelta 与 Promise 完成重复发送；`buildTranslationBody` 增加 `chat_template_kwargs: { enable_thinking: false }`（hy-mt2 reasoning=0，兼容 Qwen4 等思考模型）。
  - `finalizeUtteranceText` 在中文直通后、最终请求前用 `canReusePartialTranslation` 检查规范化文本一致且 `partialDone` → 复用部分译文（`translate final reused partial`）；真实英/日短句因稳定前缀停在句尾前几词，未命中，保留为边界优化。
  - 新增 `discardUtterance`：噪声/过短/失败/队列溢出句子发 `subtitle-result {id, discard:true, final:false}` 并中止翻译；`renderer/app.js` 按 id 移除字幕行。
  - 版本/文件名升 1.2.2，`.gitignore` 加 `release-1.2.2/`；新增 `tests/translation-scheduling.test.js`（8 条）。
- 验证：
  - 单测：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js` 13/13 PASS。
  - 真实 hy-mt2 英文 e2e：请求 7 次（基线 10 次）；请求体 `enable_thinking:false`、reasoning=0；首内容 25–46ms、总耗时 37–125ms；最终译文 `部落首领召唤了那个男孩。` / `并给了他50枚金币。`。
  - 注入 1000ms 流式卡顿：日志 `translate partial supersede oldChars=13 newChars=22`；新请求先返回且旧译文未见晚到回写。
  - 日文 e2e：5 次请求；短碎片未触发；噪声句 `id=1-3` 产生 discard 事件。
  - 音乐/语音集成回归（SenseVoice + Whisper + mock 翻译）：7/7 PASS（纯音乐 0 请求、中文直通 0 请求、带 BGM 人声正常、Whisper 正常）。
  - 便携 exe 干净 profile 探针：exit=0；`version=1.2.2`；双引擎 ready；默认配置干净；证据 `release-1.2.2/verify/win-1.2.2-portable-probe.{png,log}`。
- 产物：`release-1.2.2/TV-Atlas-1.2.2-win-x64.exe`，418,619,203 bytes，SHA-256 `B699B4E1BD42BCC80F41949F948A1E4196E14FBD7EB115119A80C26ACECAB095`；1.2.1 / 1.2.0 / 1.1.3 旧产物未改动。
- 文档：`docs/wiki/releases/v1.2.2.md`、`docs/wiki/05-iteration-log.md`、01/03/04/wiki README、README 已同步。

### 1.2.1（2026-12-18，Windows 本地测试构建）

- 需求：纯音乐时字幕只提示“音乐”，不翻译；继续优化 1.2.0 字幕体验。
- 实现：
  - `subtitle-sensevoice-worker.js` 结果新增 `event` 字段（原始 SenseVoice 事件标签）。
  - `subtitle.js` 新增 `MUSIC_LABEL='音乐'`、`normalizeSenseEvent`、`isExplicitMusicTranscript`、`isShortBgmHallucination`、`isMusicResult`（已导出便于测试）。
  - 判定：SenseVoice `event=<|BGM|>` 且清文本为空/噪声/极短碎片（如 `The.`、`我.`、`。`）才算纯音乐；实测 `人声+BGM` 也返回 BGM，因此完整人声句子（如 `开饭时间早上9点至下午5点。`）继续正常识别与翻译。
  - 连续 2 次部分命中纯音乐 → 发 `subtitle-original`（`music:true, final:false`）显示“音乐”预览并暂停该句后续部分解码；句末 `subtitle-result`（`music:true`，原文/译文均为“音乐”，`translated:true`）兜底；不调用翻译、不更新 `previousPair`、不污染 `sessionLanguage`。
  - Whisper 准确档：转写后调用 SenseVoice 子进程对同一段 PCM 做事件/短文本分类；纯音乐同样输出“音乐”且不翻译。
  - `renderer/app.js`：字幕行新增 `music` 状态；连续纯音乐复用最后一条音乐字幕行；音乐预览被真实语音覆盖时清理旧状态。
  - 单测 `tests/music-classification.test.js`（5/5 通过）。
- 验证：
  - 真实模型集成（SenseVoice/Whisper + 模拟翻译 HTTP）：合成纯音乐 3.4s 有预览 + 最终“音乐”、0 翻译请求；SoundHelix 真实器乐 12s 三个 3.4s 片均判为音乐；中/英文 `test_wavs` 正常；中文+25% 背景音乐仍识别为中文语音；Whisper 纯音乐→“音乐”0 请求、Whisper 英文语音正常翻译。
  - 打包版 `release-1.2.1/win-unpacked` 与便携 exe 干净配置探针：exit=0、`version=1.2.1`、双引擎 ready、默认配置干净；证据 `release-1.2.1/verify/win-1.2.1-portable-probe.{png,log}`。
- 产物：`release-1.2.1/TV-Atlas-1.2.1-win-x64.exe`，418,617,743 bytes，SHA-256 `1DFEF1118D52C9CC8CF25E5A44A80077F4646961EDEFD1CDA849BA7B6EC164F4`；1.2.0 旧产物未改动。

### 1.2.0（2026-12-18，已发布）

- `subtitle.js` 重构为双引擎字幕引擎：
  - `auto`（默认）/ `realtime` / `accurate` 模式；SenseVoice 实时前缀 + LocalAgreement + 句末最终解码；Whisper 整句回退。
  - 翻译改为 SSE 流式（`stream:true`、`temperature:0`、`max_tokens:140`），支持取消/最终优先、中文/粤语直通、上一句上下文。
  - 两个 ASR 引擎通过 `child_process.fork`（`serialization:'advanced'`）启动独立子进程，解决 `sherpa-onnx-win-x64` 与 `onnxruntime-node` 的 `onnxruntime.dll` 同进程冲突（报错 `The operating system cannot run %1`）。
  - IPC 事件新增 `subtitle-translation`；`subtitle-original`/`subtitle-result` 带行 `id`。
- `subtitle-sensevoice-worker.js` 新增；`subtitle-whisper-worker.js` 改为兼容子进程（保留 `worker_threads` 兼容便于单测）。
- `preload.js`、`renderer/index.html`、`renderer/styles.css`、`renderer/app.js`：滚动字幕带（最近 3 条、最新高亮、流式译文原位更新）、识别模式/粤语设置、调试状态增加 `lines`。
- `package.json`：版本 1.2.0；新增 `subtitle-sensevoice-worker.js` 到 files/asarUnpack；`sensevoice/models/sense-voice` 与 `whisper/models` 加入 extraResources；`npm run model:fetch` 同时下载两个模型。
- 多平台补齐（2026-12-18）：在 Linux x64 Docker `node:20-slim` 中交叉构建并发布 `TV-Atlas-1.2.0-linux-x64.AppImage`、`TV-Atlas-1.2.0-mac-x64.zip`、`TV-Atlas-1.2.0-mac-arm64.zip`；Linux/macOS 桌面端可正常启动，字幕引擎仅在 Windows 启用（`subtitleAvailable=false`），包内仍沿用统一配置附带双模型资源。
- `tools/fetch-sensevoice-model.js`、`licenses/FunASR-MODEL_LICENSE.txt`、`THIRD_PARTY_NOTICES.md`、README、`docs/wiki/`、本文件。

## 3. 关键设计决定（踩坑记录）

1. **不能让两个原生 ASR 库在同一进程加载**：worker_threads 不隔离 DLL；必须 fork 子进程。主进程 `subtitle.js` 的 `spawnSlot` 是唯一启动点，退出/异常自动重启最多 3 次。
2. **为什么不用“预播放缓存”**：YouTube iframe 与系统回环只能采当前音频，无法预读；延迟优化靠 SenseVoice 前缀解码 + LocalAgreement + 流式翻译（详见 `docs/wiki/02-technology-options.md`）。
3. **中文直通**：SenseVoice 已返回中文原文时直接作为大字译文，不调用翻译接口；部分文本满足 `isMostlyChinese` 时实时更新大字显示。
4. **LocalAgreement 边界**：ASCII 文本若公共前缀末尾字母后仍有字母/数字/连字符，退回到上一个空格，避免送半词。
5. **模型许可**：SenseVoice 代码 MIT，但权重为 FunASR Model Open Source License Agreement v1.1（须注明来源并保留模型名）；`licenses/` 与模型目录 `MODEL_LICENSE.txt` 随包附带。
6. **构建输出**：1.2.0 输出目录为 `release-1.2.0/`（已加入 `.gitignore`），四平台产物均在该目录（Windows exe + Linux AppImage + macOS x64/arm64 zip），避免覆盖 `dist/` 和 `release-dist/` 里带有用户原配置的 1.1.3 产物；1.2.1 输出目录为 `release-1.2.1/`，仅构建 Windows x64 便携包，不覆盖 1.2.0。
7. **纯音乐判定不能只看 BGM 事件**：SenseVoice 对带背景音乐的人声也会返回 `<|BGM|>`；必须结合短/噪声文本阈值，否则会把正常节目（尤其配乐新闻/访谈）全部标成“音乐”。
8. **翻译优化先调度、后模型/提示词**：hy-mt2 单请求本身很快，主要损耗来自过密半句请求、LM Studio 偶发 700–900ms 流式停顿阻塞、重复翻译与事件重复；1.2.2 以“≥2 英文词 / ≥3 CJK 单位”门控 + 已出译文后 supersede + 事件去重为主。提示词对比无显著收益，暂不重写。
9. **丢弃噪声行必须通知渲染层**：此前 `utterances.delete()` 只清引擎状态，渲染层会留下 `翻译中…` 或半句噪声行；统一走 `discardUtterance` 发 `subtitle-result {discard:true, final:false}`，并置 `finalDone=true` + abort 翻译，避免迟到事件复活行。`final:false` 保持现有等待最终结果的测试/调用方语义。
10. **完整分句翻译不能信任末尾自动句号**：SenseVoice 部分解码每个结果末尾都会带句号；连续两次相同 partial 会让 LocalAgreement 把句号写入 `committedText`。1.2.3 的分句预览忽略“整段末尾的句末标点”，只把内部闭合分句或逗号/分号/冒号纳入部分翻译，句末交给最终解码；同时清理相同 partial 滞留在 `committedText` 的尾部自动句号。
11. **提前收句需要静音门槛**：仅凭句末标点提前收句会被部分解码自动句号误触发（实测 64ms 门槛会把一句切成三段、并出现误识别）；加入 ≥224ms 静音门槛后既保留提前收句，又不误切；实时 VAD 静音收句 280ms、部分间隔 280ms。
12. **翻译 KV 缓存取舍**：真正的 LLM KV cache 由推理服务端管理，OpenAI 兼容接口无法直接读写；应用层用 512 条 LRU 结果缓存（`baseUrl + model + 归一化原文`）消除相同内容二次请求。key 不含上一句上下文，换取循环/重复台词更高命中率；temperature=0 下同一句译文基本稳定，代价是不同上下文中的代词可能有细微差异。
13. **无标点语言尽早预览要限制频率**：早期草稿不设“稳定 ≥200ms”时间门槛——LocalAgreement committed 在连续语音中每 280–330ms 更新一次，会在更新前重置计时导致永不触发；改为“闭合分句优先 + CJK 单位 ≥4 + 每个 utterance 最多一次早期草稿”。英文等拉丁语言不做早期草稿（半句会诱导模型乱猜）；草稿译文带 `provisional` 并写入缓存，最终结果覆盖修正。
14. **3800ms/2800ms 上限降低被实测否决**：把 `maxUtteranceMs` 从 3400 降到 2800 会把日文长句从中间截断、丢失后半句上下文产生错误译文且重译请求飙升；保留 3400ms 安全上限，把提前收句静音门槛从 224 调到 256ms 避免异步负载下误切，首条译文延迟由草稿预览与句末投机翻译共同降低。
15. **句末投机翻译要与部分翻译、取消、会话生命周期一致**：最终 ASR decode 与 speculative 翻译并行；最终文本与 speculative 候选规范化一致才复用，不一致/异常/丢弃/切会话必须 abort 并清理，避免旧请求回写 `previousPair` 或缓存；取消后走原有最终缓存→部分复用→最终翻译链路。

## 4. 本地开发/构建/测试

```powershell
cd D:\code\omarchy\tv-atlas-win
npm install
npm run model:fetch        # 下载 Whisper base + SenseVoice int8 到本地（Git 忽略）
npm start                  # 开发模式
npm run dist               # 默认输出 dist\TV-Atlas-1.2.5-win-x64.exe
```

本次 1.2.0 发布实际构建命令（输出到独立目录，保留旧产物）：

```powershell
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/'
npx electron-builder --win portable --x64 --config.directories.output=release-1.2.0
```

1.2.1 本地测试构建命令：

```powershell
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/'
npx electron-builder --win portable --x64 --config.directories.output=release-1.2.1
node --test tests/music-classification.test.js
```

1.2.2 本地测试构建与测试命令：

```powershell
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/'
npx electron-builder --win portable --x64 --config.directories.output=release-1.2.2
node --test tests/music-classification.test.js tests/translation-scheduling.test.js
```

1.2.3 本地测试构建与测试命令：

```powershell
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/'
npx electron-builder --win portable --x64 --config.directories.output=release-1.2.3
node --test tests/music-classification.test.js tests/translation-scheduling.test.js
```

- 真实模型 e2e 测试桩在临时目录 `%TEMP%\tv-translate-bench\`（`e2e-122.js` 诊断版、`e2e-supersede.js` 注入 1000ms 卡顿版、`e2e-cache.js` 两轮缓存验证版，均未入库），环境变量：`MODEL_BASE=http://127.0.0.1:1234/v1`、`MODEL_NAME=hy-mt2-1.8b`、`TEST_WAV=en|ja`。不依赖也不写入个人凭据。
- 音乐/语音集成回归桩在 `%TEMP%\tv-music-probe\integration.js`（SenseVoice + Whisper + 本地 mock 翻译 HTTP）。

Linux / macOS 交叉构建命令（Linux 主机 Docker `node:20-slim`，挂载工程到 `/proj`；需先准备 `whisper/models` 与 `sensevoice/models/sense-voice`）：

```bash
docker run --rm -v "$PWD/proj:/proj" -w /proj \
  -e ONNXRUNTIME_NODE_INSTALL_CUDA=skip \
  -e npm_config_onnxruntime_node_install_cuda=skip \
  -e ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
  -e ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
  -e npm_config_registry=https://registry.npmmirror.com \
  node:20-slim bash -c 'set -e; npm install --no-audit --no-fund; npx electron-builder --linux AppImage --x64; npx electron-builder --mac zip --x64 --arm64'
```

- **坑**：`onnxruntime-node@1.20.1` 的 postinstall 在 Linux x64 默认尝试从 GitHub 下载 CUDA EP tgz，访问不了 GitHub 会导致 `npm install` 超时失败；本项目只用 CPU，必须设置 `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` 跳过（CUDA 用不到）。
- 产物在 `proj/dist/`，再拉回本地 `release-1.2.0/`；Linux 构建会安装 `sherpa-onnx-linux-x64`，`package.json` files 的排除规则会剔除 `onnxruntime-node` 的 linux/darwin 二进制；由于非 Windows 不启动字幕 worker，不影响启动。

### 多平台包验证摘要（1.2.0）

- Linux AppImage：`--appimage-extract` 成功；headless 启动探针（`--ozone-platform=headless --no-sandbox --disable-gpu`）exit=0，`version=1.2.0`、`platform=linux`、`subtitleAvailable=false`、默认配置干净、地球仪/频道 UI 渲染正常；截图 `release-1.2.0/verify/linux-1.2.0-headless.png`。
- Linux `linux-unpacked`：同探针 exit=0、`version=1.2.0`、桥接 hooks 齐全。
- macOS x64 / arm64 zip：`unzip -t` 无错误；`Info.plist` 版本 1.2.0；主程序分别 Mach-O x86_64 / arm64；`app.asar` 版本 1.2.0 且核心文件齐全；`Resources` 下 SenseVoice/Whisper 模型与许可存在。未在真实 macOS 运行（交叉构建、未签名），首次打开可能需右键「打开」/`xattr -cr`。
- GitHub Release id `487195032` 现有 4 个资产（win id `898465395`、linux id `898527062`、mac x64 id `898531830`、mac arm64 id `898535572`，均 `state=uploaded`）；内网 Gitea Release id `336` 及 4 个资产随 Gitea 仓库于 2026-12-18 删除释放空间。
- GitHub Release `v1.2.2`（id `487399501`，2026-12-18 发布）：1 个资产 `TV-Atlas-1.2.2-win-x64.exe`（id `899365663`，`state=uploaded`，418,619,203 bytes）；<https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.2.2>。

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
- 1.2.0 四平台产物（均在 `release-1.2.0/`）：
  - `TV-Atlas-1.2.0-win-x64.exe`：418,616,220 bytes，SHA-256 `FA194E439D1A5C0CFEC3B29B91898CD95AFFA7A5AA74554AB92D8012DD362B37`
  - `TV-Atlas-1.2.0-linux-x64.AppImage`：366,928,919 bytes，SHA-256 `5d479e1189f3b138e819572767d9b72e07e23553aae4c6874a767f40f66dd2bf`
  - `TV-Atlas-1.2.0-mac-x64.zip`：355,044,024 bytes，SHA-256 `4fe0fe1dabcb2e8b0f3e92d6f53ec86673a94da3a97c0984600c29cb92190257`
  - `TV-Atlas-1.2.0-mac-arm64.zip`：350,893,188 bytes，SHA-256 `5849d42b26faaa9b6f6c14676b43d4d7186074f50c7ece1f69fa10011d9188ba`

## 5. 已知限制与下一步

- 1.2.1 纯音乐边界：主要覆盖 BGM + 空/噪声/极短文本；极少数音乐若被模型幻觉出完整长句可能仍按语音处理；带 BGM 的极短人声回复（≤1 个 CJK 或 ≤3 个拉丁字母，如 `OK.`）可能被当作“音乐”。后续如需更稳可评估 Silero VAD/专用音乐分类器（会增加模型与子进程）。
- 1.2.1 / 1.2.2 / 1.2.3 / 1.2.4 / 1.2.5 均仅本地构建了 Windows 版；1.2.2 源码已推送并发布 GitHub Release `v1.2.2`；1.2.1、1.2.3、1.2.4、1.2.5 源码在 GitHub `main`，尚未创建 tag/Release；内网 Gitea 仓库已删除；待用户验收后决定是否为后续版本发 Release 以及是否补 Linux/macOS 包。
- 1.2.5 翻译边界：
  - 默认 `previewMode=early` 下，韩语/日语等无标点 CJK 语音会在稳定前缀 ≥4 单位时先上屏一条草稿译文（每 utterance 最多一次），句末最终译文覆盖；英文等拉丁文本仍只在闭合分句/句末翻译。
  - `maxUtteranceMs` 保持 3400ms（未采纳 2800ms，实测会截断长句丢上下文）；提前收句静音门槛 256ms；3.4s 切句仍可能在连续长句中间截断并保留 160ms 重叠。
  - 句末 speculative 翻译在 ASR 最终解码期间并行发起；最终文本与候选规范化一致才复用（日语样例 2/2 命中）；韩语/英文因最终文本与最后假设不一致会取消投机请求并走常规最终翻译（不影响最终译文，但多 1–2 次并行请求）；最终延迟的剩余瓶颈为 ASR 句末解码与最终/投机翻译串行等待。
- 1.2.3 / 1.2.4 翻译与缓存边界：
  - 完整分句模式在无逗号/分号/冒号的连续长句上不发送部分译文，只等句末或 3.4s 切句的最终翻译（用部分预览换取译文自然度；长句 ≥12 英文/数字词或 ≥24 CJK 单位有兜底预览）；中文/粤语直通不受影响。
  - 提前收句需要当前已有 ≥224ms 静音且稳定前缀或当前部分文本以句末标点结尾；若说话人中途停顿不足 224ms 不会提前切句；超过 224ms 的自然停顿可能被当作句末（与 280ms 静音收句一致）。
  - **1.2.4 持久化缓存**：默认 `cacheBackend=sqlite`，缓存保存在 `<dataDir>/translation-cache.sqlite`（含识别原文与中文译文，属于字幕内容落盘，用户可在字幕设置点“清空翻译缓存”或切到“仅内存”）；默认上限 30 天 TTL / 50,000 条 / 50MB（文件+WAL+SHM），每 64 次写入按 `last_hit_at` LRU 清理；损坏库及 `-wal`/`-shm` 改名为 `.corrupt-<时间戳>` 保留，不自动删除；`node:sqlite` 不可用自动回退内存；`resetSession` 不清缓存；`stop()` 关闭连接。
  - **1.2.4 key 与失效**：key=`v2|zh-Hans|p1|baseUrl(去尾斜杠)|model|normalizeComparableSource(text)`，并校验 `source_norm`；接口地址、模型名、目标语言、提示词版本变化自然隔离，不会误用旧模型译文；只缓存成功且非空的译文，不缓存失败/取消；key 不含上一句上下文，同一句在不同上下文共用译文（`temperature=0` 下通常稳定）。
  - **1.2.4 可选 Redis**：`cacheBackend=redis` + `redisUrl`（仅 `redis:`/`rediss:`，不写日志）；Redis key 为 `tvatlas:tr:v1:` + sha256(key)，值存译文字符串并带 `EX` TTL；单次命令超时 180ms、连接超时 800ms，失败后 30 秒内跳过 Redis 并回退内存+本地 SQLite；Redis 模式同时写本地 SQLite 作为断线兜底；`clear` 会 SCAN+DEL `tvatlas:tr:v1:*` 并清本地。
  - 真正 LLM KV cache 由 LM Studio/llama.cpp 服务端管理，OpenAI 兼容接口无直接 KV 控制字段；系统提示词保持固定前缀，服务端可自行复用；应用层结果缓存（内存+SQLite/Redis）覆盖“同样内容不二次请求翻译”。`node:sqlite` 在 Node 22/24 会打印 ExperimentalWarning，属正常提示；缓存由 Electron 主进程单进程访问，无多进程写竞争。
- 1.2.2 翻译调度边界：
  - 句末复用 `canReusePartialTranslation` 仅在已完成稳定前缀与最终文本规范化一致时命中；真实 English/Japanese 短句因 LocalAgreement 通常停在句尾前 1–3 词，命中率低，句末通常仍有一次最终翻译（约 100–250ms）。
  - LM Studio 偶发 700–900ms 首字/流尾停顿属于服务端行为；部分请求已有可见译文时 supersede 可避免被旧流阻塞；若首次请求即卡顿且尚无任何译文，只能等待或由最终翻译兜底。
  - `partialFailedSource` 只在稳定前缀增长后重试；如果翻译服务持续不可用，部分译文不会反复请求，句末最终翻译仍会尝试并展示错误。
- 模型升级调研结论（尚未实施）：当前 `sherpa-onnx-node@2.0.4` 未暴露 Qwen3-ASR / Rumble-2-Flash / FireRedASR2-CTC 配置，直接替换需升级或补绑定；翻译已按本机 Hy-MT2-1.8B Q4_K_M 实测调优，识别准确档可评估 Rumble-2-Flash int8（618MB）或 FireRedASR2-CTC（740MB）做句末修正。
- 部分解码短前缀可能短暂误识别，最终结果会修正；长句 3.4s 切分（160ms 重叠）。
- 实时字幕仅 Windows；Linux/macOS 1.2.0 桌面包已构建并发布，但不启用字幕引擎。若后续要做跨平台字幕，需分别处理音频采集（PipeWire/PulseAudio monitor、ScreenCaptureKit/BlackHole）、目标平台 `onnxruntime-node`/`sherpa-onnx` 二进制打包与 `subtitleAvailable` 平台判断。
- 可继续优化方向：部分解码节流、原生流式模型对比、本地 llama.cpp 翻译选项、HLS 预延迟缓存、字幕导出；1.2.4 已完成跨重启持久化缓存（SQLite 默认 + 可选 Redis），1.2.5 已完成尽早草稿与句末投机翻译；后续可评估累计短语包/常用语预热（打包常用语言高频短语与术语表）、草稿/最终字幕样式区分与按频道清理缓存。
- 发布大文件上传经验：GitHub 直传在高带宽下可能被重置，使用 `curl --limit-rate 8M -H "Expect:" --http1.1 -4` 可成功；token 从仓库外本机文件读取，禁止入库/写入文档。

## 6. 安全与数据注意事项

- 不得把个人 API Key、内部接口地址、内网 Gitea 凭据、`state.json`、带个人配置的旧 exe 提交或上传；发布包必须来自干净源码 + 干净配置探针。
- 不删除/覆盖旧产物与用户数据；删除前必须先列清单并获用户确认。
- 日志 `%APPDATA%\TV Atlas\subtitle.log` 与持久化缓存文件 `%APPDATA%\TV Atlas\translation-cache.sqlite`（及 `-wal`/`-shm`）可能包含识别文本与译文，反馈问题或分享数据前注意脱敏；不要在用户未确认时删除缓存或 `.corrupt-*` 备份。
- 发布前检查：`git status --short` 不含 `whisper/models/`、`sensevoice/models/`、`dist/`、`release-*`、`state.json`、token 文件。
- 每轮迭代记录统一追加到 `docs/wiki/05-iteration-log.md`；本轮为 [1.2.3 详细记录](docs/wiki/05-iteration-log.md#123-详细记录2026-12-18)。