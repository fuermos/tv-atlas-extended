# TV Atlas Extended（非官方增强版）

基于 [dincercelik/omarchy-tv-atlas](https://github.com/dincercelik/omarchy-tv-atlas)（MIT）的非官方移植与扩展：保留原版可旋转地球仪、全球电视频道信号点、搜索、收藏、最近观看和随机选台体验，并扩展为 **多平台桌面端 + Docker Web 版 + 收音机模式 + Windows 内置实时字幕（Linux/macOS 实验性外置 ASR 采集）+ 多语言字幕翻译与 Edge TTS 朗读 + 自定义 M3U/XMLTV EPG + 多主题自定义配色**。

> 本项目与原作者 Dincer Celik、Radio Atlas 作者 Akshar Patel 以及 Famelack 均无关联，不代表其官方发布或背书。

## 功能特性

- **Docker Web 安全加固 + 翻译多端点级联熔断（1.16.0 已发布）**
  - **Web 监听与鉴权边界**：`server/server.js` 重构为可测试工厂 `createTvAtlasServer(options)`，默认监听 `127.0.0.1:7094`；`docker-compose.yml` 默认仅映射 `127.0.0.1:7094:7094` 并设置 `HOST=0.0.0.0`（容器内）、`security_opt: no-new-privileges:true`、`cap_drop: ALL`。设置 `TV_ATLAS_TOKEN` 即开启全站鉴权（除 `/api/health`）：支持浏览器 Basic 弹窗（用户名 `TV_ATLAS_AUTH_USER`，默认 `tv-atlas`，密码为 token）或 `Authorization: Bearer <token>`；未授权返回 401 + `WWW-Authenticate`，常量时间比较；`/api/health` 仅返回 `{ok,version,authRequired}`，不再暴露目录源；全站附加 `X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options`、`Permissions-Policy` 安全头；`POST` 请求体上限 64KB（超限 413）。
  - **CORS 默认关闭、显式 opt-in**：Web 端不再默认返回 `Access-Control-Allow-Origin: *`，仅当设置 `TV_ATLAS_CORS_ORIGIN`（具体 origin 或 `*`）才启用并校验 Origin 预检，不合法 origin 返回 403；`server/core.js` 与 `artwork-proxy.js` 支持 `corsOrigin` 参数，Electron 本机中继保持原有回环访问兼容。
  - **Docker 构建修复**：`Dockerfile` 改用 `node:22-slim`，补齐根目录 `package.json`、`artwork-proxy.js`、`network-guard.js` 拷贝，修复容器启动缺依赖；`docker-compose.yml` 镜像标签更新为 `tv-atlas-web:1.16.0`。
  - **字幕翻译多端点级联 / 熔断**：字幕设置新增备用翻译端点（`fallbackBaseUrl` / `fallbackModel` / `fallbackApiKey`），主端点网络错误、超时、HTTP 错误或空译文时自动切换备用端点（流式与非流式均支持），备用 key 独立不继承主 key；失败端点进入 30 秒冷却，冷却期内优先健康端点；外部取消（`AbortError`）不触发切换；连接测试返回 `usedFallback/endpointCount/model`；修复模块级翻译重试日志作用域隐患。
  - **验证**：Windows `npm run lint:syntax` 通过、`npm test` **182 pass / 0 fail / 0 skipped**（新增 `tests/v1160-features.test.js` 6 条）；Linux Docker `node:22-slim` **181 pass / 0 fail / 1 skipped**；Docker `tv-atlas-web:1.16.0-test` 实机构建并通过 `/api/health`、401/200 Basic/Bearer 鉴权验证；源码与 Windows 打包版 Electron smoke `ok:true`；四平台包与 `release-1.16.0/` 校验通过。
- **mili-tts 精修音色 + 内置/本地部署开关（1.15.0）**
  - **三款精修音色**：语音朗读新增引擎 `mili-tts`，可选 `suqing`（苏晴，女声默认）、`linxi`（林溪，女声）、`luchuan`（陆川，男声）；沿用统一语速（-50..50 → 0.5–1.5x）与试听/播报链路，缓存按 provider 保存 MIME。
  - **内置 / 本地部署开关**：关闭「使用本地部署服务」时使用随应用打包的官方 v0.3.1 SIMD WASM 运行时离线合成（约 12.09 MB 资产，worker_threads 独立线程，无需联网或 Docker）；开启后请求 OpenAI 兼容 `POST /v1/audio/speech`（`{model:'mili-tts', input, voice, speed, response_format:'wav'}`），支持自定义服务地址与可选 Bearer API Key，默认地址 `http://192.168.0.50:8765`。
  - **实现与打包**：新增 `mili-tts-shared.js`（配置清洗/音色/语速）、`mili-tts-runtime.js`（worker 管理与本地 HTTP 客户端）、`mili-tts-worker.js`（内置 WASM 合成）及 `mili-tts/` 资产（含上游 LICENSE/NOTICE）；`tts-engine.js`/`subtitle.js`/`main.js`/`preload.js` 与字幕设置 UI 同步；`asarUnpack` 解包 worker、shared 与资产；新增 `tests/v1150-mili-tts.test.js` 6 条，Electron smoke 增加内置/本地合成与开关显示 E2E。
  - **播报配置独立于运行态**：字幕设置中「语音播报译文」可随时勾选并保存（含 mili 模式/地址/Key/音色），不再要求实时字幕与翻译正在运行；实际播报与 PiP 播报按钮仍由运行时门控（字幕运行中且翻译开启），停止字幕/关闭翻译只停播不清除已保存偏好。
  - **验证**：Windows `npm test` **176 pass / 0 fail / 0 skipped**；Linux Docker 175 pass / 0 fail / 1 skipped；`npm run lint:syntax` 通过；源码/打包版 Electron smoke `ok:true`（内置/本地两条链路、配置不受门控）；`verify-package.js` 通过（Windows 711 files / 2,333,337 bytes；Linux/macOS 712 files / 2,332,769 bytes）；`release-1.15.0/` 四平台包已生成并完成校验。
  - **内网服务与联动（2027-01-01）**：50 已部署共享 mili-tts 服务 `http://192.168.0.50:8765`（Docker Compose，`/vol1/1000/docker-compose/mili-tts`，健康检查通过；三音色 125–204ms 返回 3.1–3.6s 音频）；OpenMAIC 路由已接入 `MiniMax → mili-tts → Edge TTS` 降级链（OpenMAIC 源码未改，支持 WAV 响应）。
- **多线路测速优选、外置 ASR 验收 CLI 与 Radio Browser 契约守卫（1.14.0 已发布）**
  - **外置 ASR 验收 CLI**：新增 `tools/asr-connection-check.js` 与 `npm run asr:check`，复用字幕引擎 `testExternalAsr`，支持超时、模型、鉴权环境变量与 JSON 输出；仅输出脱敏 endpoint/耗时/HTTP 状态/错误分类，不打印 API Key、原始 URL 或响应正文；`tests/v1140-features.test.js` 用本地 HTTP mock 覆盖 200/401/缺 URL 并断言密钥不泄露。当前无真实局域网 ASR 端点，真实验收待提供端点。
  - **多线路测速与优选**：新增 `renderer/source-quality.js`（`TVSourceQuality`：延迟/重定向评分 0–100、等级、地区受限与固定错误分类、最多 8 线路排序、脱敏会话摘要最多 200 条）与 `renderer/row-actions.js`（`TVRowActions`：右键菜单复制脱敏地址 + 多线路并发测速，完成后自动选择最佳线路、1.8s 关闭，失败保留当前线路，单线路隐藏测速）；`renderer/playback-controller.js` 新增 `normalizeSourceOrder` 保证从最佳线路起遍历全部线路且不重复。
  - **Radio Browser 契约守卫**：新增 `server/radio-api.js` 统一生成世界/随机/国家/搜索路径，布尔参数固定小写 `true`，标签搜索保持 `/json/stations/search?tag=...&limit=80`；`server/core.js` 改为调用该模块。
  - **渲染器继续拆分**：`renderer/app.js` 从 3,469 行 / 143,780 bytes 降至 3,421 行 / 141,564 bytes，右键菜单与测速逻辑迁入独立模块。
  - **验证**：Windows 170 pass / 0 fail / 0 skipped、Linux Docker 169 pass / 0 fail / 1 skipped，`npm audit --omit=dev` 0 漏洞；源码/打包版 Electron smoke、UI 探针、`verify-package.js` 通过；四平台包在 `release-1.14.0/`。
- **CI 跨平台打包校验、渲染器继续拆分与直连失败代理重试（1.13.0 已发布）**
  - **CI 打包校验**：GitHub Actions 新增 `package-unix` 矩阵 job，在 `ubuntu-latest` 与 `macos-latest` 构建解包应用，运行跨平台 `tools/verify-package.js` 校验 asar 版本/必需模块/无模型，并用 `SMOKE_EXE` 执行打包版 Electron smoke；`tools/electron-smoke.js` 新增基于 CDP `Fetch.enable` 的本地 mock HLS/direct 流 E2E，验证 HLS 403 故障切换与直连失败经同源代理重试，不依赖外网。
  - **渲染器继续拆分**：新增 `renderer/playback-controller.js`（播放控制器、故障切换、YouTube、健康记录与脱敏 trace）与 `renderer/subtitle-settings.js`（字幕弹窗、样式预览、TTS、字幕历史、内置/外置 ASR 测试与诊断复制）；`renderer/app.js` 从 4,473 行 / 199,249 bytes 降至 3,469 行 / 143,780 bytes（约 -22% 行数）。
  - **直连失败代理重试**：`renderer/url-safety.js` 新增 `isLikelyPublicStreamUrl`；非 HLS、非电台公网直连线路失败后，经同源 `/stream` 代理仅重试一次，再失败才切换下一线路；主进程 `/stream` 仍做权威 DNS + 公网校验。
  - **频道右键复制脱敏地址**：列表右键菜单新增「复制频道地址（已脱敏）」，经 `redactUrl` 脱敏后复制首线路地址，支持 Escape/点击外部关闭与 `ContextMenu`/`Shift+F10` 键盘打开。
  - **验证**：Windows 160 pass / 0 fail / 0 skipped、Linux Docker 159 pass / 0 fail / 1 skipped，`npm audit --omit=dev` 0 漏洞；源码与打包版 Electron smoke、UI 探针、`verify-package.js` 通过；四平台包在 `release-1.13.0/`。
- **渲染器拆分、内置 ASR 自检与 SSRF 加固（1.12.0 已发布）**
  - **渲染器模块拆分**：`renderer/app.js` 从 5,159 行降至 4,473 行；新增 `renderer/subtitle-diagnostics.js`（脱敏诊断与缓存统计格式化）、`renderer/custom-source.js`（自定义 M3U/XMLTV EPG/流拨测控制器）、`renderer/view-helpers.js`（纯视图辅助），`index.html` 按依赖顺序加载，`verify-package.js`/`electron-smoke.js`/`lint:syntax` 同步检查。
  - **Windows 内置 ASR 自检**：字幕设置新增「内置 ASR 自检」与共享 ASR 工具行，支持 SenseVoice/Whisper 独立 worker 探测与 Smart Turn 端点探测，返回逐项耗时、摘要与错误分类（`unsupported/model_missing/timeout/...`）；非 Windows 明确提示不支持；新增 IPC `subtitle:test-builtin-asr`。
  - **脱敏诊断**：内置与外置 ASR 诊断统一通过白名单脱敏（不含路径、API Key、URL 查询参数），「复制 ASR 诊断」复制 JSON 快照；`subtitleDiagnostics` 模块提供可单测的纯函数。
  - **安全加固与回归测试**：`network-guard.js` 统一共享 IPv4/IPv6 公网判定，IPv6 仅允许 `2000::/3` 公网单播并封禁映射/6to4/NAT64/Teredo/文档/ULA/link-local 等；流拨测与台标代理对尾点主机名（`localhost.`、`.local.`、`.internal.`、`.home.arpa.`）与每跳重定向重新校验；新增 `tests/v1120-security.test.js` 8 条、`tests/v1120-features.test.js` 7 条。
  - **验证与清理**：Windows 151 pass / 0 fail、Linux Docker 150 pass / 0 fail / 1 skipped，四平台包在 `release-1.12.0/`；已清理 50 主机旧 `node:20-slim` 镜像与 `proj-1.8.0`–`proj-1.11.0` 历史构建产物，保留其他项目镜像与当前构建环境。
- **字幕样式设置与实时预览（1.11.0 已发布）**
  - **实时样式调节**：字幕设置弹窗新增内置字幕字号（12–32px）、背景不透明度（0–90%）、描边宽度（0–4px，0.5 步进）、最多显示行数（1–3 行），提供复用真实字幕样式的实时预览框与「恢复默认样式」；保存后内置字幕与悬浮字幕窗同步生效，设置弹窗与 `#subtitleOverlay` 实时预览/应用样式变量。
  - **配置与兼容**：`subtitle.js` 新增 `inlineFontSize/subtitleBackgroundOpacity/subtitleOutline/subtitleMaxLines` 默认值与清洗（旧配置回退默认）；新增共享 UMD 模块 `renderer/subtitle-style.js`（样式归一化、CSS 变量、inline/overlay 预览模型）；`main.js`/悬浮窗同步描边与行数。
  - **测试与验证**：新增 `tests/v1110-features.test.js` 6 条，Windows 136 pass / 0 fail、Linux Docker 135 pass / 0 fail / 1 skipped；Electron 源码/打包版探针与 UI 探针（实时预览、悬浮窗模式、恢复默认、保存回填）通过；四平台包在 `release-1.11.0/`。
- **外置 ASR 诊断、台标代理缓存治理、多线路回退与 Regional 标记（1.10.0，已包含在 1.11.0 中）**
  - **外置 ASR 测试连接与诊断**：测试连接支持超时设置（100–60000ms，默认 12s），返回并展示耗时、HTTP 状态、模型、请求/响应字节数、空转写提示与错误分类（`config/auth/endpoint/payload/rate_limit/server/http/timeout/network/response`），每类附带中文排查提示；错误与 endpoint 自动脱敏，不再泄露 API Key/凭据。字幕设置新增「复制 ASR 诊断」按钮，复制 JSON 诊断（不含 API Key 与原始带凭据 URL）。
  - **台标统一走代理缓存**：`artworkSrc` 强制经 `artwork?url=...` 代理，Web bridge 补齐 `window.tvAtlas.artworkUrl`；无代理接口时直接返回空（fail-closed，不再直连外链）。列表行与播放器台标均走缓存，加载失败自动隐藏容器。`artwork-proxy.js` 新增 64MB / 500 条 LRU 上限、`cacheStats()`/`pruneCache()` 与同 URL single-flight，失败仍回退 stale cache。
  - **全 URL 入口安全校验**：目录（Famelack/Radio Browser）、自定义 M3U、持久化状态统一拒绝带用户名密码、非 http(s)、含空白/控制符/反斜杠或超 2048 字符的流/台标/主页地址；外置 ASR 端点仍允许 localhost/局域网以兼容本地服务。
  - **同频道多线路与自动回退**：自定义 M3U 按 `tvg-id` 或频道名合并同频道后续线路到 `mirrors`（最多 6 条），目录多流/电台原始 URL 同样保留镜像；列表显示「· N 线路」，播放器显示「线路 i/N」。播放失败自动切换下一线路重试，全部失败时提示「所有 N 条线路均失败」。
  - **地区受限（Regional）**：流拨测识别 HTTP 403/451 为可能地区受限；HLS fatal error 或直连播放失败后二次拨测确认 403/451 时，行内显示「地区受限（Regional）」与警示色、健康度记录 regional 计数并持久化（不改变冷却阶梯），成功播放后自动清除；自定义源弹窗与诊断快照显示地区受限数量。
  - **CI 与打包校验**：CI test 矩阵三平台运行 Electron 探针；新增 `package-windows` job 构建 Windows `--dir` 包、运行 `tools/verify-package.js`（无依赖解析 asar，校验必需文件、版本一致、禁止夹带模型）并执行打包版 smoke；新增 `tests/v1100-features.test.js` 8 条测试，Windows 130 pass / 0 fail。
- **网络加固、URL 凭据脱敏与主机限流（1.9.0 已发布）**
  - **URL 凭据脱敏**：新增共享模块 `renderer/url-safety.js`。自定义源弹窗的状态行、错误信息、EPG 状态、拨测结果、最终重定向地址、导入来源标签、调试快照与诊断信息均隐藏 URL 中的用户名/密码、整个查询参数与片段（显示为 `?…`）；主进程调试 console 日志同样脱敏。可编辑输入框与持久化的原始 M3U/EPG 地址保持不变，便于继续使用带 token 的订阅链接。
  - **复制脱敏诊断信息**：自定义源弹窗新增「复制脱敏诊断信息」按钮，复制 JSON 快照（版本、平台、EPG 状态与脱敏地址/错误、自定义频道数量与前 5 个示例、源健康度统计）；界面另有提示行说明凭据会自动隐藏。
  - **按主机限流与 429/503 退避**：新增 `network-guard.js`。流拨测/EPG 拉取默认每主机最多 2 并发、间隔 250ms 排队；遇到 HTTP 429/503 按 `Retry-After`（秒或 HTTP 日期，下限 150ms、上限 8s）或 400ms→800ms 指数退避最多重试 2 次，并对该主机设置冷却；`/stream` 中继每主机最多 6 并发，429/503 时设置冷却且不自动重试。
  - **DNS pinning 收尾**：拨测/EPG 与 `/stream` 中继在请求前解析并校验全部地址，随后通过自定义 `lookup` 把实际 TCP 连接固定到已校验的公网 IP，不再在连接阶段重新解析；重定向仍逐跳重新校验，最多 4 跳；保留桌面 VPN fake-IP（198.18/19）放行逻辑。User-Agent 更新为 `TV-Atlas/1.9`。
  - **测试与 CI**：新增 `tests/v190-features.test.js`（URL 脱敏、主机限流并发/间隔/冷却、本地 HTTP 验证 pinned lookup、429/503 重试与错误脱敏、`Retry-After` 解析）；`tools/electron-smoke.js` 检查 `TVUrlSafety` 与诊断按钮；Windows 122 条单测全通过。
- **安全加固、源健康度、EPG 自动刷新与可访问性（1.8.0 本地候选）**
  - **安全与资源上限**：流地址拨测、HLS 播放列表与外置 ASR 响应改为流式限长读取（外置 ASR 1MB/30 秒）；SSRF 校验补齐保留网段、IPv6/NAT64 映射与非法主机；XMLTV 拒绝 `<!DOCTYPE`/`<!ENTITY`，M3U 4MB / XMLTV 12MB 上限；HTTP 中继/静态响应加 `nosniff`、`Referrer-Policy`、`X-Frame-Options`；Edge TTS 限制 WebSocket 负载与音频总量。依赖 `sharp@0.35.6`、`tar@^8.2.1` 安全升级，生产依赖 `npm audit` 0 漏洞。
  - **源健康度阶梯冷却**：频道连续失败 2 次进入 30 分钟冷却、3 次 24 小时、4 次及以上 7 天；成功播放自动清零；上一台/下一台跳过冷却源，列表行显示冷却剩余时间，自定义源弹窗显示冷却统计并可一键重置（最多持久化 500 条）。
  - **EPG 状态与自动刷新**：自定义源弹窗显示加载中/成功条数/空/失败原因与更新时间，新增「立即刷新」；已保存 EPG 地址加载成功 1 小时后自动后台刷新，失败时保留上次成功节目单；XMLTV 被 DTD/ENTITY 拒绝时明确报错。
  - **字幕/TTS 看门狗**：ASR worker 加载或识别超时后自动终止并重启（5 分钟内最多 3 次，避免卡死）；TTS 播放超时自动跳过当前句，队列不再永久卡住。
  - **双细节地球仪与界面字号**：接入上游 `c559a6e` 双细节地图（1:50m 高细节 + 1:110m 世界概览，两国界文件各 177 features）；主题弹窗新增界面字号 100% / 115% / 130%，列表、播放器信息、EPG 与地图提示同步缩放。
  - **可访问性与 CI**：频道列表可聚焦并维护 `aria-activedescendant`，搜索框补 `aria-label`；新增 `tools/electron-smoke.js`（CI Linux xvfb 下真实 Electron 渲染层探针）与独立生产依赖 `npm audit` job；外置 ASR 设置补充请求/响应协议与限制说明。
- **修复外语原文/翻译丢失（1.7.2 本地候选）**
  - **Whisper 语种误判交叉纠正**：`accurate` 模式下 Whisper base 在动漫/背景音乐等短句上易把日语误判为 `zh`，且原先首句检测后会锁定整个会话，导致后续全部按中文转写；又因 `language=zh` 且文本「像中文」被直通规则跳过翻译，悬浮窗再把原文=译文去重，最终只剩怪异中文、原始语言字幕消失。现在同一段音频已解码的 SenseVoice 若给出 `ja/ko/en/yue` 且文本非空，会以 SenseVoice 文本与语言为准（不增加额外推理请求），恢复原文小字 + 中文译文大字；非 `zh` 的 Whisper 结果（es/ca 等）不受影响；`sessionLanguage` 仅在交叉纠正后或置信度 ≥1.5 时锁定，避免首句低置信误判污染会话。
  - 仍可手动在字幕设置把「源语言」设为实际语言作为兜底；已有误锁会话重启应用或重新开字幕即可。
- **语音播报小开关 + 原声归零 + 系统本地 TTS + 重复词抑制（1.7.1 本地候选）**
  - **播报小开关**：播放小窗新增「播报 开 / 播报 关」按钮（与字幕、翻译同样式）；**必须先开启字幕且开启翻译**才有资格开启，任一关闭（或停止字幕、关闭翻译）时立即自动关闭播报并停播，配置同步落盘为关闭；字幕设置里的「语音播报译文」复选框同样受此门控并显示引导提示。
  - **翻译重复词语不重复读**：朗读前自动折叠连续重复的词语/短语（如「谢谢谢谢谢谢」→「谢谢」、「欢迎来到直播间」×2 → 一次、`hello hello` → 一次、`This is`×3 → 一次），同时保留正常中文叠词（妈妈、看看、哈哈）；相邻句归一化后相同仍只读一次。字幕显示文本不变。
  - **原声音量调节 + 一键归零**：字幕设置 → 语音播报区域新增「原声音量（电视 / 电台原声）」滑块（0–100%，实时同步播放器音量并落盘）；旁边「原声 0」按钮及播放器控制栏新增的 `0` 小按钮可一键把原声音量调到 0；向上拖动原声音量会自动解除静音。
  - **TTS 跟读提速**：积压队列改为 latest-wins（最多保留 1 条待播，旧句直接丢弃），正在播报时也允许对下一句 interim 译文节流预取（450ms 节流、单请求在途）；Edge 与系统语音共用重复词折叠与连续去重。
  - **系统本地 TTS 可选**：新增「语音引擎」选择——`Edge 在线语音（更自然，需要网络）` / `系统本地语音（更快、离线，音色取决于系统）`；系统引擎走 `speechSynthesis`，无网络合成等待，自动按目标语言匹配本地音色，支持试听、语速与音量。当前这台 Windows 上中文可选 Microsoft Huihui（女）、Microsoft Kangkang（男）、Microsoft Yaoyao（女），系统 SAPI 另有 Microsoft Huihui Desktop（zh-CN 女）与 Microsoft Zira Desktop（en-US 女）。
- **多语言翻译 + Edge TTS 朗读 + 自定义 M3U/EPG + 模块拆分（1.7.0 本地候选）**
  - **多语言字幕目标语言**：字幕设置新增「翻译目标语言」，支持简体中文（默认）、繁體中文、English、日本語、한국어、Español、Français、Deutsch、Русский、Português 共 10 种；每种语言独立提示词、缓存键与默认音色，短语包/术语表仅在简体中文目标下启用；目标语言与检测语言一致时自动直通。
  - **翻译重试**：翻译接口返回 HTTP 429 / 503 时按 `Retry-After` 或指数退避重试最多 2 次（单次等待上限 8 秒），流式请求重试前清空半截内容，外部取消可中断。
  - **Edge TTS 朗读译文**：字幕设置新增「语音播报译文」开关与「播报」小开关，仅朗读最终译文（自动跳过纯音乐/标点/音乐标签），连续重复文本与重复词语只读一次；支持 Edge 在线 10 种语言音色与系统本地语音引擎、语速 -50%～+50%、音量 0～100%、试听测试。Edge TTS 客户端内置 Sec-MS-GEC v2 token，无需 Python 边车；1.7.1 起待播队列只保留最新 1 条（latest-wins），正在播报时也会对下一句 interim 译文做 450ms 节流预取，切台/停止/关闭字幕或翻译立即停播并关闭播报。TTS 语料缓存落盘 `userData/tts-cache`（默认 100 MB / 30 天 LRU），同文本同音色直接命中缓存；字幕设置可查看缓存条目/字节/命中率并清空。
  - **字幕导出校对**：导出格式新增 WebVTT（`WEBVTT` 头 + 点号时间戳）；新增字幕历史编辑器（最近 200 条可逐条修改原文/译文或删除，导出仍用完整历史）。
  - **自定义 M3U / XMLTV EPG / 流地址拨测**：标题栏「源」按钮打开面板——支持粘贴或从 URL 加载 M3U 播放列表（清洗 `tvg-id`/台标/分组、仅允许 http/https、最多 500 频道、按当前 TV/Radio 模式导入并持久化）；支持 XMLTV EPG（SSRF 防护拉取、仅解析当前时间前 3 小时至后 48 小时节目、按 `tvg-id` 在播放器信息区显示当前/下一节目、缓存 60 分钟、启动自动刷新）；支持流地址安全拨测（拒绝本机/内网/链路本地与凭据 URL，逐跳复验重定向，返回状态码/类型/耗时/最终地址/ICY 台名）。
  - **渲染器模块化与大列表**：从 `renderer/app.js` 拆出 `tv-utils.js`、`tts-player.js`、`library-tools.js`；频道列表滚动改为 rAF 节流 + 窗口化复用（`computeWindow`），避免每次滚动重建整屏 DOM。
- **Linux/macOS 实验性外置 ASR 字幕 + 自动 CI + 高对比主题（1.6.0 本地候选）**
  - **Linux/macOS 实验性系统音频采集**：字幕设置新增「实验性：允许 Linux/macOS 采集系统音频」开关（默认关闭，仅非 Windows 显示）；开启后识别模式强制为外置 ASR（OpenAI 兼容 `/v1/audio/transcriptions`），内置本地引擎选项禁用；未开启或未填外置 ASR 地址时给出中文引导，配置完成后状态显示「外置 ASR 就绪 · 实验性系统音频采集已开启」。Linux 启用 `PulseaudioLoopbackForScreenShare`（依赖 PulseAudio / PipeWire loopback），macOS 启用 `ScreenCaptureKitAudio`（macOS 13+，需屏幕录制权限）；Linux/macOS 包仍不携带字幕模型。
  - **GitHub Actions 自动测试**：新增 `.github/workflows/ci.yml`，push `main` 与 PR 时在 Ubuntu / Windows / macOS + Node 22 上自动运行 `npm ci`、`npm run lint:syntax`、`npm test`。
  - **高对比主题与键盘可访问性**：新增第 7 套主题「高对比」（纯黑底、白字、`#ffe14d` 强调色、3px 黄色焦点环）；帮助页补充 `TAB / SHIFT+TAB` 与 `ENTER / SPACE` 键盘操作说明。
  - 新增 `tests/subtitle-platform.test.js` 4 条单测；Windows 下跨平台字段保持隐藏、原有内置双引擎行为不变。
- **安全加固、瘦身与外置 ASR 测试（1.5.0）**
  - **台标代理缓存**：电台图标不再由渲染层直连第三方，改走主进程本地 `/artwork`（Web 版同路由）代理与磁盘缓存；校验 http(s)、无内嵌凭据、主机名合法，每跳含重定向（最多 3 跳）解析并固定公网 IP，8 秒超时、1 MiB、1024×1024，仅接受 PNG/JPEG/GIF/非动画 WebP，拒绝 SVG/HTML；CSP `img-src` 收紧为 `'self' data: http://127.0.0.1:*`。
  - **Linux / macOS 包瘦身**：SenseVoice / Whisper / Smart Turn 模型改为仅 Windows 打包；Linux AppImage 128 MB（原 375 MB）、macOS zip 约 119–124 MB（原 359–363 MB），Windows 保持完整字幕功能。
  - **外置 ASR 连接测试**：字幕设置的外置 ASR 区域新增测试按钮，向 `/v1/audio/transcriptions` 发送 0.5 秒测试音频，12 秒超时，返回耗时、模型名、识别文本或明确错误。
  - **上游兼容吸收**：TV Atlas v1.1.0 台标校验思路；Radio Atlas 放大国界清晰度、流失败具体原因、目录镜像 TLS 重试、空 `url_resolved` 回退原 URL、焦点/减少动画/ARIA 无障碍改进。
- **收音机整合与 TV / Radio 一键切换（1.3.0）**
  - 顶部新增 `TV / Radio` 切换器：电视继续使用 Famelack 目录；收音机接入免费开放的 **Radio Browser** 公共目录（`de1`/`at1`/`nl1`/`fi1`/`all` 多镜像自动回退），首次加载全球 500 个带地理坐标的热门电台，24 小时本地目录缓存，国家/地区/随机/搜索（按名称与标签合并）与收藏、最近、上次电台全部独立持久化，不与电视收藏混用。
  - 收音机播放舞台：显示 LIVE RADIO 台标（加载失败回退 FM 占位）、电台名称、国家/编码/码率/标签、动态光晕与均衡器动画；流媒体统一经本地 `/stream` 中继以支持 **M3U / PLS / M3U8** 播放列表解析（自动提取首个流 302 跳转，HLS 继续重写播放）；收音机主页按钮可在系统浏览器打开。
  - **收音机也能用实时字幕与翻译**：Windows 下沿用系统回环音频采集正在播放的收音机声音，`字幕` 开关与电视共用识别/翻译管线；1.6.0 起 Linux/macOS 可在字幕设置中开启实验性系统音频采集并配合外置 ASR 使用。
  - 已验证真实播放 `Jazz24`、`101 SMOOTH JAZZ` 等电台，搜索/收藏/模式切换隔离与持久化通过探针验证。
  - **收音机 PiP 底部独立字幕带（1.3.1）**：舞台区底部预留字幕空间（普通 124px / expanded 170px），字幕贴底全宽深色渐变、仅显示当前行且原文/译文各最多 2 行、隐藏普通 chip 与重复“翻译中…”，解决字幕遮挡台名/台标；电视模式保持原覆盖样式。
- **字幕 / 翻译双开关（1.3.0）**
  - 播放小窗标题栏拆成两个独立按钮：**「字幕」** 控制实时识别采集与字幕显示；**「翻译」**（`翻译 开` / `翻译`）独立控制是否翻译。
  - 关闭翻译时：继续识别并显示原文（大号主字幕，纯音乐仍只显示“音乐”），不显示“翻译中…/翻译失败”，**不调用翻译模型、短语包或缓存**；在途翻译立即中止，当前句回退原文。开启翻译即恢复短语包 → 本地 KV 缓存 → 流式 LLM 翻译。
  - 翻译开关持久化到字幕配置；悬浮字幕窗同步按原文去重显示。快捷键 `Ctrl+Shift+C` 仍用于开关字幕识别。
  - **翻译缓存先读与启动热预载（1.3.1）**：句末投机翻译先查 KV 缓存（命中直接复用、不再发 LLM 请求）；启动时将最近至多 512 条 SQLite 热条目预载入内存 LRU（日志 `translation cache preloaded entries=...`）。读取顺序为短语包/术语表 → 内存 LRU → Redis（如配置）→ SQLite → LLM；ASR 原文不缓存，草稿 `memoryOnly` 不读磁盘。
- **6 套主题 + 自定义配色（1.3.0）**
  - 顶部调色板按钮打开「外观主题与配色」：**午夜（默认）、海洋、极光、森林、琥珀、晨光（浅色）** 6 套主题，即时切换并持久化。
  - 支持独立调整 **强调色** 与 **背景色**（可分别“跟随主题”/恢复默认）；自定义背景会按亮度自动切换深/浅文字与地图配色，地球仪、面板、按钮、地图信号点与下方提示框同步换色。
- **多平台桌面端**：同一套 Electron 代码支持 Windows、Linux、macOS 构建；无边框窗口、系统托盘、全局媒体键、深浅色主题与窗口状态记忆；1.2.11 恢复 Windows / Linux / macOS 全平台打包发布，并提供 GitHub Actions 多平台构建工作流（`.github/workflows/build-release.yml`）。1.3.0 起同步四平台构建并支持应用内一键升级。
- **GitHub 一键升级（1.2.11）**：标题栏下载图标、托盘菜单与 macOS 应用菜单均可 `Check for Updates…`；通过 GitHub Release API（失败回退 releases.atom）检查最新版本，自动匹配当前平台资产（Windows x64 便携 exe / Linux x64 AppImage / macOS x64 或 arm64 zip），显示 Release notes、下载进度与状态，下载后校验大小与 SHA-256（API digest），随后一键安装：Windows 退出后由 PowerShell helper 启动新版便携 exe；Linux 备份旧 AppImage 为 `.bak-<版本>-<时间戳>` 后替换并重启（失败自动恢复）；macOS 自动替换 `.app`（安装位置不可写或处于 AppTranslocation 时提示手动安装并定位下载包）。1.2.11 之前版本不含更新器，首次需手动下载 1.2.11 安装，之后可直接应用内一键升级。
- **Docker Web 版**：`node:20-slim` 镜像，一条 `docker compose up -d --build` 即可在浏览器访问；与桌面端共享频道抓取/缓存核心 `server/core.js`。
- **实时简体中文字幕（1.2.12，Windows 桌面版）**
  - **旧配置默认翻译模型自动迁移到 `hy-mt3-1.8b`（1.2.12）**：修复从旧版本升级且保留旧 `state.json` 时默认模型仍显示旧值的问题。读取旧配置时按 `defaultsVersion` 一次性把历史默认模型 `hy-mt2-1.8b`（1.2.9 默认）与 `qwen3-4b-instruct-2507`（1.2.0–1.2.8 默认）迁移到当前默认 **`hy-mt3-1.8b`**，旧 `127.0.0.1:1234/v1` 地址迁移保持生效；其他自定义模型保留，迁移后用户在设置里手动选回 `hy-mt2-1.8b` 并保存也不会在下次启动被覆盖（`defaultsVersion: 2` 已记录）。可选模型列表、缓存 key 隔离与翻译行为不变；同步构建四平台 1.2.12 包并验证旧配置迁移/干净配置/结构检查（74/74 单测）。
  - **多平台打包与 GitHub 一键升级（1.2.11）**：发布 `TV-Atlas-1.2.11-win-x64.exe`、`TV-Atlas-1.2.11-linux-x64.AppImage`、`TV-Atlas-1.2.11-mac-x64.zip`、`TV-Atlas-1.2.11-mac-arm64.zip` 四平台包；应用内更新器显示当前版本/平台、Release notes 与下载进度，校验 SHA-256 后按平台一键升级；新增 `updater.js` 纯 Node 核心（10 条单测，全部 73/73 通过）与 GitHub Actions 多平台构建 workflow。实时字幕仍仅 Windows 启用，Linux/macOS 可正常使用播放与一键升级。
  - **Hy-MT3 默认模型 + 官方调用参数 + 字幕体验增强（1.2.10）**：默认模型切到 **`hy-mt3-1.8b`**，默认接口改为共享局域网 LM Studio **`http://192.168.0.3:1234/v1`**（使用方无需显卡/本地模型，仍只要 LM Studio 提供 OpenAI 兼容接口即可；旧配置里的 `127.0.0.1`/`localhost` LM Studio 默认地址会自动迁移）；翻译请求改为 Hy-MT3 官方推荐的单轮短指令 + `temperature 0.7 / top_p 0.6 / top_k 20 / repetition_penalty 1.05`，`max_tokens` 按原文长度动态限制、术语表占位符自动追加保留指令，缓存 key 升至 `p2`（旧 p1 缓存自然失效但不删库）。同一版本新增：设置页会话延迟指标（首字幕/首译文/已记录句数）、字幕历史记录导出（CSV / SRT / TXT）、**独立置顶透明悬浮字幕窗**（可拖拽、调字号/透明度，默认关闭）。实测真实 SenseVoice + `hy-mt3-1.8b` 韩语首译文 1284ms / final 4117/8262/8331ms、日语首译文 1701ms / final 5194/7084ms；两轮缓存 cold 6 请求 → warm 4 请求/2 条磁盘命中；63/63 单测通过。
  - **默认翻译模型改为 `hy-mt2-1.8b`（1.2.9）**：字幕默认模型从早期的 `qwen3-4b-instruct-2507` 改为轻量专用翻译模型 `hy-mt2-1.8b`（当时默认配合本机 LM Studio `127.0.0.1:1234/v1`；1.2.10 起默认切到局域网 `192.168.0.3:1234/v1` 与 `hy-mt3-1.8b`）。已有旧配置里若已保存过模型名仍以用户保存值为准；设置里也可随时改回 Qwen 或其他 OpenAI 兼容模型。
  - **缓存可见性治理 + 语义断句 Smart Turn（1.2.8）**：修复设置页缓存统计永远显示 0 的异步 bug，SQLite 新增“累计命中次数 / 命中条目数”，弹窗打开时每 2 秒自动刷新；缓存 key 升级为 `v3|zh-Hans|p1|接口|模型|g术语表哈希|NFKC归一化原文`，草稿 partial 只读写内存 LRU、归一化长度 <4 的碎片不落盘，避免大量一次性半句/短碎片污染 SQLite 和“假命中”；同 key 并发请求合并为一次（单飞）；升级后无术语表时仍会按 v2 key 读透旧缓存，命中后自动迁移写入 v3。音频断句新增完整度判断（句末标点、日/韩终结形式、续接助词、英文虚词结尾），SenseVoice 在 280ms 停顿后按完整度自适应等待（完整 280ms / 不确定 600ms / 未完成最长 900ms），配 smart turn v3.2 int8 语义端点模型（220ms 预算，不可用回退文本规则）；3.4s 上限改为软上限，明确未完成可延至 5.2s。实测日/英最终句全部短语包命中、韩语完整长句不再被 3.4s 误截，持久化缓存双会话与旧 v2 缓存读透迁移均通过。
  - **内置短语包扩充到 825 条（1.2.7）**：`dictionary/phrases.jsonl` 从 155 条增加到 **825 条**自写高频口语/播报套话（日 327 / 韩 244 / 英 254），覆盖寒暄、客套、致谢道歉、指令回应、日常问答、新闻播报、天气灾害、YouTube 订阅点赞与结束语、广告衔接、体育娱乐反应等；短句近似匹配候选上限 240→600。实测真实 SenseVoice + `hy-mt2-1.8b`：新增条目组成的日/韩/英测试音频**最终句全部短语包精确命中**（英文 0 请求；日/韩草稿预览阶段仍有少量模型请求，最终句不请求）。
  - **内置短语包 + 术语表（1.2.6）**：只读内置短语包与术语表占位符保护。翻译链路变为 **短语包 → 本地 KV 缓存 → LLM**：命中即在本地返回，不产生请求；支持精确匹配、ASR 语言判错时的唯一源匹配、重复音折叠（`시청해해주셔서` → `시청해주셔서`）与 ≤24 字符短句的近似匹配（相似度 ≥0.94），长句永不做模糊。设置里可开关，缓存状态会显示“短语包 N 条 · 命中 X（精确 A / 近似 B）· 术语 N 条”。用户也可把自己的短语/术语 JSONL 放进 `<用户数据目录>/dictionary/`。
  - **尽早草稿预览 + 句末投机翻译（1.2.5）**：针对韩语/日语等无标点连续语音，部分翻译在已有闭合分句时仍优先翻分句；没有标点时默认 `previewMode=early`，对稳定前缀中 ≥4 个 CJK 单位先发起一次草稿预览译文（每个 utterance 最多一次，句末最终译文覆盖修正；英文等拉丁文本不做早草稿，避免半句乱猜），设置里可切回 `clause` 完整分句模式。句末发起 SenseVoice 最终解码的同时并行发起投机翻译，最终文本与候选规范化一致则直接复用。实测真实 SenseVoice + `hy-mt2-1.8b`：日文首条译文 4485→1690ms（-62%）、韩语 4000→1374ms（-66%），最终译文与 1.2.4 保持一致。提前收句静音门槛调整为 256ms（保留 3.4s 句长上限）。
  - **持久化类 Redis KV 翻译缓存（1.2.4；1.2.8 治理升级）**：默认使用 Electron 内置 `node:sqlite` 将成功译文落盘到本机 `translation-cache.sqlite`（重启应用后仍可命中），与 512 条内存 LRU 组成双层缓存；缓存 key 含接口地址、模型、目标语言、提示词版本、术语表哈希与归一化原文（1.2.8 为 v3，无术语表时兼容读透旧 v2 行并迁移），换模型/改接口/改术语表自动隔离；默认 30 天 TTL、最多 5 万条、50MB（按最近命中 LRU 清理）；设置里可切换“仅内存（不落盘）”或“Redis 共享”（填写 `redis://` / `rediss://`，失败自动回退本地 SQLite），并可查看命中统计和“清空翻译缓存”。只缓存成功且非空的译文。真实同音频双会话 e2e：首轮 6 次请求/2 条落盘，重启新引擎实例后 **4 次请求（仅草稿/碎片）、2 条 SQLite 命中、磁盘累计命中 2 次**；预置 v2 旧缓存后升级样本命中旧译文并自动迁移 v3。
  - **完整分句翻译 + 提前收句 + 翻译缓存（1.2.3）**：部分翻译只取稳定前缀中已闭合的完整分句（逗号/分号/冒号/句内句末标点），不再发送末尾未闭合半句；SenseVoice 部分结果在已有 ≥224ms 静音且文本以句末标点结束时提前收句，静音收句 340→280ms、部分解码间隔 360→280ms；新增应用内 512 条 LRU 翻译结果缓存（1.2.4 起扩展为持久化双层缓存）。真实 SenseVoice + `hy-mt2-1.8b` 英文 7.15s 样例翻译请求 7→2 次、日文 5→3 次。
  - **翻译调度优化（1.2.2）**：针对本机 LM Studio + `hy-mt2-1.8b` 调整翻译节奏——部分翻译仅在累计新增 ≥2 英文词或 ≥3 个 CJK 单位时重译，减少半句直译闪动；旧部分翻译已出内容后若新稳定前缀达标则直接取消旧请求并翻译最新前缀（不被偶发长尾卡顿阻塞）；译文事件去重、句末相同文本可复用已完成译文；噪声/失败临时行自动清理；请求体携带 `enable_thinking:false` 兼容思考模型（对 hy-mt2 无副作用）。
  - **纯音乐提示（1.2.1）**：检测到无有效人声的纯音乐时，字幕只显示“音乐”，不调用翻译接口；带背景音乐的人声仍正常识别并翻译；连续纯音乐合并为一条字幕。
  - 播放小窗标题栏新增「字幕」与独立「翻译」两个开关及字幕设置（⚙），快捷键 `Ctrl+Shift+C` 开关字幕识别；字幕改为**滚动双语字幕带**，保留最近 3 条、最新一条高亮，英文长句也更容易跟上。
  - **低延迟双引擎**：默认 `自动` 模式使用 SenseVoiceSmall int8（`sherpa-onnx-node`，中 / 英 / 日 / 韩 / 粤）做增量识别；其他语言或手动选择「高准确 · Whisper」时回退到 Whisper base ONNX（q8）整句识别。
  - **流式增量管线**：能量 VAD 每约 0.28 秒发送当前语音前缀做部分解码，连续两次假设取最长公共前缀（LocalAgreement）作为稳定前缀并送入流式翻译；部分翻译只翻译已闭合分句（无标点长句超 12 词/24 CJK 兜底），翻译请求 `stream:true`，SSE token 增量上屏；句末或静音停顿后按完整度判断/Smart Turn 语义端点最终解码覆盖修正；翻译结果带内存 LRU + SQLite/可选 Redis 缓存；中文/粤语原文直接跳过翻译接口。
  - 随包提供 SenseVoice int8、Whisper base 与 Smart Turn v3.2 int8 模型；应用启动时以独立子进程加载双 ASR 引擎并在主进程懒加载 Smart Turn，退出时随应用终止，无需 Python 或单独启动 ASR 服务（两个 ASR 引擎分别隔离进程，避免 Windows 下不同版本 `onnxruntime.dll` 冲突）。
  - 通过 Windows 系统回环音频采集当前播放的声音；原文 + 译文叠在视频下方，最新译文先以流式片段显示，再被最终译文覆盖修正。
  - 停止播放或切换频道自动关闭音频采集；设置弹窗可配置识别模式、接口地址、模型名、API Key、源语言、预览翻译（尽早预览 / 完整分句）、是否显示原文、独立悬浮字幕窗（开关/字号/透明度）、翻译缓存模式（SQLite 本地持久化 / 仅内存 / Redis 共享）与 Redis 地址，可查看会话延迟指标与缓存条目/命中统计、导出字幕记录（CSV/SRT/TXT）、清空翻译缓存，并可测试接口连接。
  - 默认接口指向共享局域网 LM Studio：`http://192.168.0.3:1234/v1`，默认模型 `hy-mt3-1.8b`，API Key 留空。旧配置中保存的历史默认模型 `hy-mt2-1.8b` / `qwen3-4b-instruct-2507` 会在 1.2.12 首次读取时自动迁移到 `hy-mt3-1.8b`（迁移后在设置里手动改回 `hy-mt2-1.8b` 保存会被保留）；兼容 LM Studio、Ollama、Qwen 等 OpenAI 格式服务；外网/其他环境使用请在设置中改成自己的接口地址。
  - 音频仅在本地识别，只有识别出的文字会发送到你配置的翻译接口，不上传音频。
  - 技术与调研文档见 [`docs/wiki/`](docs/wiki/README.md)（架构、技术选型对比、调研结论、版本演进与发布说明）。
- **播放体验修复**
  - YouTube Error 153 修复：为 YouTube / Google 请求补齐 Referer、Chrome UA 与 client hints，并监听 iframe 导航，避免慢速网络下误判加载失败。
  - YouTube 登录：桌面端提供应用内 Google 登录窗口，以及「在浏览器打开」按钮（复用系统浏览器登录状态）。
  - HLS 直播流走 Electron 主进程本地回环中继并做 SSRF 防护，兼容 VPN / 代理的 fake-IP DNS（`198.18.0.0/15`）。
- **数据源**：电视频道数据来自公开的 [Famelack TV Dataset](https://github.com/famelack/famelack-data)，默认按多个镜像依次尝试并本地缓存 24 小时；收音机目录来自社区免费开放的 [Radio Browser](https://www.radio-browser.info/)（多镜像按顺序尝试，24 小时本地缓存）；本仓库不打包任何直播流内容。

## 实时字幕快速配置

1. 在提供翻译服务的局域网机器（默认 `192.168.0.3`）上启动 [LM Studio](https://lmstudio.ai/)，搜索并加载轻量翻译模型 **`hy-mt3-1.8b`**（模型标识以 LM Studio 的 `/v1/models` 返回为准，常见为 `hy-mt3-1.8b`）。如果本机有显卡也可加载其他 OpenAI 兼容模型。
2. 加载模型时把 GPU Offload 拉满，Context Length 设为 4096 或 8192。
3. 在 LM Studio 的 Developer / 本地服务页点击 **Start Server**，开启局域网访问（默认端口 `1234`）；使用方无需安装 LM Studio 或有显卡。
4. 打开 TV Atlas，播放任意频道后点击标题栏「字幕」（或按 `Ctrl+Shift+C`）。
5. 打开字幕设置（⚙）：
   - 识别模式：保持默认 `自动` 即可（中/英/日/韩/粤走 SenseVoice 实时；其他语言或手动选“高准确”走 Whisper）
   - 接口地址：默认 `http://192.168.0.3:1234/v1`（旧配置的 `127.0.0.1:1234/v1` 会自动迁移；外网或自建服务请按实际修改）
   - 模型名：默认 `hy-mt3-1.8b`；如果你在 LM Studio 里用了别的标识，可访问 `http://192.168.0.3:1234/v1/models` 查看 `id` 后填写
   - API Key：服务未开启鉴权则留空
   - 预览翻译：默认 `尽早预览`（无标点也先显示草稿译文，句末修正）；若更在意少闪动可选 `完整分句`
   - 悬浮字幕：可勾选「独立置顶悬浮字幕窗」，拖动到视频上并调整字号/透明度；默认关闭
   - 翻译缓存：默认 `SQLite 本地持久化`（重启后仍命中）；不想让字幕内容落盘可选 `仅内存`；需要多设备共享可填 `redis://...` 选 `Redis 共享`
   - 点击「测试翻译接口连接」，成功后保存
6. 字幕识别日志位于 Windows 用户数据目录的 `subtitle.log`（默认 `%APPDATA%\TV Atlas\subtitle.log`）；识别一段时间后可在字幕设置点击「导出字幕记录」保存 CSV/SRT/TXT。

也可以使用远端的其他 OpenAI 兼容服务：在设置中改接口地址和模型名即可。翻译失败时字幕会保留原文并显示错误提示，不影响视频播放。

## 从源码构建

### 依赖准备

```bash
npm install
npm run model:fetch   # 仅构建 Windows 包需要：下载 Whisper base + SenseVoice int8 + Smart Turn v3.2 int8 模型（不随 Git 仓库提交）
# 也可单独下载：npm run model:fetch:whisper / npm run model:fetch:sensevoice / npm run model:fetch:smart-turn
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
npx electron-builder --win portable --x64 --publish never
# 生成 dist\TV-Atlas-1.6.0-win-x64.exe（便携单文件）
```

构建配置会把 `subtitle-whisper-worker.js`、`subtitle-sensevoice-worker.js` 与 `node_modules` 解包到 `resources/app.asar.unpacked`，并把 `whisper/models`、`sensevoice/models/sense-voice`、`smart-turn/models` 分别放入 `resources/whisper/models`、`resources/sensevoice/models/sense-voice`、`resources/smart-turn/models`。`dist/`、`test-shots/`、`whisper/models/`、`sensevoice/models/` 与 `smart-turn/models/` 均不提交到仓库。

### Linux / macOS 桌面版

```bash
npm run dist:linux   # 生成 Linux x64 AppImage
npm run dist:mac     # 生成 macOS x64 / arm64 zip（可在带 Docker 的 Linux 环境交叉构建）
```

Windows 下实时字幕默认启用内置本地模型（SenseVoice / Whisper）与系统回环采集；**1.5.0 起字幕模型仅随 Windows 包打包**（`build.win.extraResources`），Linux / macOS 包不包含 `sensevoice` / `whisper` / `smart-turn` 模型，无需执行 `npm run model:fetch` 即可构建。**1.6.0 起 Linux / macOS 支持实验性实时字幕**：需在字幕设置勾选「实验性：允许 Linux/macOS 采集系统音频」并配置外置 ASR 地址（Linux 需要 PulseAudio / PipeWire loopback；macOS 13+ 需要屏幕录制权限）；默认关闭、仅外置 ASR，Web 版不启用实时字幕（1.3.0 起 TV/Radio 双源、字幕/翻译双开关、多主题自定义配色在所有桌面平台可用）。

当前已发布版本为 1.15.0（**GitHub Release [`v1.15.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.15.0)**；新增 mili-tts 三款精修音色、「内置 / 本地部署」开关与「语音播报配置独立于字幕运行态」，详见 [releases/v1.15.0.md](docs/wiki/releases/v1.15.0.md)）。`release-1.15.0/` 四平台构建产物（未签名，旧 `release-1.2.0`–`release-1.14.0` 全部保留）：

- `TV-Atlas-1.15.0-win-x64.exe`（438,658,357 bytes，SHA-256 `2279958E296935F3D5E3DDF81AD742A28936B3AEFF2683567422B6FA9ADFEC86`）：Windows 10/11 x64 便携单文件，含完整字幕模型与 mili-tts 内置资产；`verify-package.js` 711 files / 2,333,337 bytes，源码与打包版 Electron smoke `ok:true`。
- `TV-Atlas-1.15.0-linux-x64.AppImage`（156,332,272 bytes，SHA-256 `7F7D21CAE6FD2649C43F5E8025CD73725700270DC39B5EB39288AC6619619914`）：Linux x64 AppImage，不含字幕模型；asar 712 files / 2,332,769 bytes，含 mili-tts 解包资产。
- `TV-Atlas-1.15.0-mac-x64.zip`（150,791,215 bytes，SHA-256 `6253F849A70A0B8D64F2B0DF6BAA9F2548AA6F47499A4090530A0AD8EB18D857`）、`TV-Atlas-1.15.0-mac-arm64.zip`（146,640,379 bytes，SHA-256 `115CD53A5D078131673B5333FAAEFAF25B2F827C537B8C6AB542BB68767EFEC9`）：macOS Intel / Apple Silicon zip，不含字幕模型，`unzip -tq` 无错误、`Info.plist` 版本 1.15.0。

上一已发布版本为 1.14.0（**GitHub Release [`v1.14.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.14.0)**；按 2027-01-01 巡检改进建议落地外置 ASR 验收 CLI、多线路测速质量评分与优选、Radio Browser API 契约守卫及继续拆分 `renderer/app.js`，详见 [releases/v1.14.0.md](docs/wiki/releases/v1.14.0.md)）。`release-1.14.0/` 发布包（未签名，四平台，旧 `release-1.2.0`–`release-1.13.0` 全部保留）：

- `TV-Atlas-1.14.0-win-x64.exe`（427,763,747 bytes，SHA-256 `045122357901E075D422EEC3FC6068097FCC87DC7EE7D6AB1091F11B6F25E301`）：Windows 10/11 x64 便携单文件，含完整字幕模型；`verify-package.js` 通过（版本 1.14.0，697 files，2,308,336 bytes，无模型）；打包版探针通过（新渲染器模块、测速菜单、mock HLS/direct 故障切换与代理重试检查）。
- `TV-Atlas-1.14.0-linux-x64.AppImage`（145,416,913 bytes，SHA-256 `1321BC95514916AD7FAB794D5B1FB4B19A0BBCDBB9DAD272D87ACB7C645593B9`）：Linux x64 AppImage，不含字幕模型；asar 核验 698 files、版本 1.14.0、含 `source-quality.js`/`row-actions.js`/`server/radio-api.js`、无模型。
- `TV-Atlas-1.14.0-mac-x64.zip`（139,945,352 bytes，SHA-256 `2C3C4AE93BEBBD7557D47BC0776AAE4805DE27BFDDB8981B2C0064DA3CAF6043`）、`TV-Atlas-1.14.0-mac-arm64.zip`（135,794,516 bytes，SHA-256 `0AF27A70384CBD3D25293E049162AA7A6A0333F2D83977698E158A61F93D5F7C`）：macOS Intel / Apple Silicon zip，不含字幕模型，`unzip -tq` 无错误、`Info.plist` 版本 1.14.0。

上一已发布版本为 1.13.0（**GitHub Release [`v1.13.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.13.0)**；按巡检日报 P0 建议落地 CI 跨平台打包校验与 mock HLS 故障切换 E2E、渲染器继续拆分、直连失败同源代理重试与频道右键复制脱敏地址，详见 [releases/v1.13.0.md](docs/wiki/releases/v1.13.0.md)）；其发布包保留在 `release-1.13.0/`：

- `TV-Atlas-1.13.0-win-x64.exe`（427,757,872 bytes，SHA-256 `70DF2FA15D1140F063C604B6D14863CA53AB05EBE812F4CBF29FC53F12784F96`）：Windows 10/11 x64 便携单文件，含完整字幕模型；`verify-package.js` 通过（版本 1.13.0，694 files，2,285,426 bytes，无模型）；打包版探针通过（新渲染器模块、mock HLS/direct 故障切换与代理重试、右键菜单检查）。
- `TV-Atlas-1.13.0-linux-x64.AppImage`（145,412,703 bytes，SHA-256 `8719FDC73E411567AC3BA4FEB6391DE47C70777205AE15BF325B71C9F580EBDC`）：Linux x64 AppImage，不含字幕模型；asar 核验 695 files、版本 1.13.0、含播放与字幕设置新模块、无模型。
- `TV-Atlas-1.13.0-mac-x64.zip`（139,940,252 bytes，SHA-256 `3FE56D9F35613B89F178EE20F644798EBE27FC6ED192B1C319F44779F8302458`）、`TV-Atlas-1.13.0-mac-arm64.zip`（135,789,416 bytes，SHA-256 `89D76D482E71D3B5DDD28699B1C346D7B353727A832A725623FA60EADB52C6B9`）：macOS Intel / Apple Silicon zip，不含字幕模型，`unzip -tq` 无错误、`Info.plist` 版本 1.13.0。

上一已发布版本为 1.12.0（**GitHub Release [`v1.12.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.12.0)**；按巡检日报 P1 建议落地渲染器拆分、Windows 内置 ASR 自检与脱敏诊断、SSRF/重定向安全加固与回归测试，详见 [releases/v1.12.0.md](docs/wiki/releases/v1.12.0.md)）；其发布包保留在 `release-1.12.0/`：

- `TV-Atlas-1.12.0-win-x64.exe`（427,748,938 bytes，SHA-256 `7C2DCEB7A6478532E8D49F5D343E1D2CEC52493CE8F0CE7EBFA071F96A5364E8`）
- `TV-Atlas-1.12.0-linux-x64.AppImage`（145,404,655 bytes，SHA-256 `68DA915C1BB0215BE2AFA6C92CA6A1AAC03555065FC6287A820E654501605947`）
- `TV-Atlas-1.12.0-mac-x64.zip`（139,934,056 bytes，SHA-256 `7FBF130E018EF30EAC0E27CCB14FD265DCA09589E4CEB472109B079A780FC46A`）、`TV-Atlas-1.12.0-mac-arm64.zip`（135,783,220 bytes，SHA-256 `60163078D32323633D95C2131DB7B42BAEC155E1D269338CEE13CC31CE9F0509`）

上一已发布版本为 1.11.0（**GitHub Release [`v1.11.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.11.0)**；落地字幕样式设置与实时预览，并累积包含 v1.10.0 的外置 ASR 诊断、台标代理缓存治理、多线路回退、Regional 标记与 CI 打包校验，详见 [releases/v1.11.0.md](docs/wiki/releases/v1.11.0.md)）；其发布包保留在 `release-1.11.0/`：

- `TV-Atlas-1.11.0-win-x64.exe`（427,740,514 bytes，SHA-256 `9C266073B1C76D41233B448D27DABECD975251C0B8FB8185DD48F26BE3C11B1E`）
- `TV-Atlas-1.11.0-linux-x64.AppImage`（145,396,317 bytes，SHA-256 `85F4CF3A53C98CEACA3DFE1AE647A461B89A0F67256173E3F4B0AFD786F1639E`）
- `TV-Atlas-1.11.0-mac-x64.zip`（139,925,429 bytes，SHA-256 `9F50D4E575FCB1A0E8FFB3AE39941A89A65F5EC75D0A1B473EE3A0CBDB15BFCA`）、`TV-Atlas-1.11.0-mac-arm64.zip`（135,774,593 bytes，SHA-256 `B1F95CA2B443555678AFE0D82B1AE65BD24E685BE50D1416A24A4AEB3EA0579C`）

上一候选 1.10.0（未单独发布，已包含在 1.11.0 中）四平台包保留在 `release-1.10.0/`：

- `TV-Atlas-1.10.0-win-x64.exe`（427,737,189 bytes，SHA-256 `1A533EA6E235119320874A1B6B73E209AF8CFEE14EC94E3E7BC0F4F3DCB69B4C`）
- `TV-Atlas-1.10.0-linux-x64.AppImage`（145,392,293 bytes，SHA-256 `4FA4E063474A288CD38D5356E5EECB5E64E153A83E2B95A252136C64D4C398BB`）
- `TV-Atlas-1.10.0-mac-x64.zip`（139,922,109 bytes，SHA-256 `5D206DA0AF06B99C332FB77463A7B6B8EACC204C9DA375942649EB70AB8651C5`）、`TV-Atlas-1.10.0-mac-arm64.zip`（135,771,273 bytes，SHA-256 `1B745B9FFEDA2A4666F1844D16D2A71AE9D3BD14854FFEB5F746453B5A3E07B3`）

上一已发布版本为 1.9.0（**GitHub Release [`v1.9.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.9.0)**；按 2026-12-27 巡检日报落地 URL 凭据脱敏、按主机限流与 429/503 退避、DNS pinning 收尾，详见 [releases/v1.9.0.md](docs/wiki/releases/v1.9.0.md)）。`release-1.9.0/` 发布包（未签名，四平台，旧 `release-1.2.0`–`release-1.8.0` 全部保留）：

- `TV-Atlas-1.9.0-win-x64.exe`（427,730,190 bytes，SHA-256 `8661DEC4DD5F65E056E55BDA01FD4AAA27893FBA2E7F85559014D4BE3EB01E4B`）：Windows 10/11 x64 便携单文件，含完整字幕模型与系统本地/Edge TTS；打包版 Electron 探针通过（含 `TVUrlSafety` 与脱敏诊断按钮检查）。
- `TV-Atlas-1.9.0-linux-x64.AppImage`（145,384,042 bytes，SHA-256 `AD9CD9FFB4E3665F18C8EC9730C0C5DE2C0AEB71907B6292F28936CFFA2C6EA7`）：Linux x64 AppImage，不含字幕模型；asar 核验 817 文件、版本 1.9.0、含 `network-guard.js` 与 `renderer/url-safety.js`、无模型。
- `TV-Atlas-1.9.0-mac-x64.zip`（139,915,181 bytes，SHA-256 `BFA65933DD9E72DC9FA246E10F9D7B72DACF46690ECAE69D0EC065BDC5DA161B`）、`TV-Atlas-1.9.0-mac-arm64.zip`（135,764,345 bytes，SHA-256 `D1EC6EC90FFAFC1079A993AEA82873E3013A2A6998E9D932EBF111CFE88FC8AC`）：macOS Intel / Apple Silicon zip，不含字幕模型，`unzip -tq` 无错误、Info.plist 版本 1.9.0。

上一本地候选 1.8.0 四平台包保留在 `release-1.8.0/`（未发布，详见 [releases/v1.8.0.md](docs/wiki/releases/v1.8.0.md)）。更早本地候选 1.7.2（四平台包保留在 `release-1.7.2/`，未发布，主要修复 Whisper 日语误判为中文导致原始语言字幕丢失与翻译被跳过，详见 [releases/v1.7.2.md](docs/wiki/releases/v1.7.2.md)）：

- `TV-Atlas-1.7.2-win-x64.exe`（427,164,847 bytes，SHA-256 `86399AC9F8DD792AC89D2C00479D7E3B7785D3F309C36B5A562AF724AFABA1AF`）
- `TV-Atlas-1.7.2-linux-x64.AppImage`（128,446,585 bytes，SHA-256 `719C2EF2C0E004BFE96BC165626CB4A64530C1F75B9861C8B4F2E846ABC38501`）
- `TV-Atlas-1.7.2-mac-x64.zip`（123,729,798 bytes，SHA-256 `1064796EF7367DB366BB71B60F5781B9AA04BF5A85DD747507433A0120FB1D00`）、`TV-Atlas-1.7.2-mac-arm64.zip`（119,578,962 bytes，SHA-256 `FC31D190505BCA4500F09BB61997B074D686BC5B9AD1106331410214FC8F0321`）

> 1.8.0 起 Linux / macOS 包较 1.7.2 增加约 12–17MB，主要来自 `sharp@0.35.6` 平台原生 `libvips` 依赖（安全升级所需）；1.9.0 包体积与 1.8.0 基本持平（Windows +4.9KB、Linux +4.1KB、macOS +5.1KB）。是否裁剪留待后续评估。

历史发布版本 1.5.0 发布包（未签名，四平台，GitHub Release [`v1.5.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.5.0)）：

- `TV-Atlas-1.5.0-win-x64.exe`（427,085,990 bytes，SHA-256 `40F4F4D2B090908EEE18D08CE4641B7C6EEBCE70DDDF9AB752591004CCEE3F8A`）：Windows 10/11 x64 便携单文件，含完整字幕模型、台标代理缓存、外置 ASR 连接测试、TV/Radio、主题与一键升级。
- `TV-Atlas-1.5.0-linux-x64.AppImage`（128,368,685 bytes，SHA-256 `39D85426385E2D46F8DFF54B95E1EC08B2F2E3DDB2BF8CF79071E62875102A1E`）：Linux x64 AppImage，不含字幕模型（较 1.4.1 瘦身约 66%），headless 探针通过。
- `TV-Atlas-1.5.0-mac-x64.zip`（123,649,128 bytes，SHA-256 `7A5FA36616EE2FA281BEF6FDC68183E26240CDC571E64947FE8B53D713FC275C`）、`TV-Atlas-1.5.0-mac-arm64.zip`（119,498,292 bytes，SHA-256 `6A422A74F5F028ACEF44218365FD04ABC11A42CCD7CB39174D4A5F3D7062B1EA`）：macOS Intel / Apple Silicon zip，不含字幕模型（较 1.4.1 瘦身约 66–67%），`unzip -tq` 无错误、Info.plist 版本 1.5.0。

1.4.1 发布包（未签名，四平台，GitHub Release [`v1.4.1`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.4.1)）：

- `TV-Atlas-1.4.1-win-x64.exe`（427,078,217 bytes，SHA-256 `6F76ED6E499076117215731D4BA86B994C36948ACD4D4C3ECDD934F3C63943E7`）：Windows 10/11 x64 便携单文件，含外置 ASR、悬浮窗/内置字幕二选一、语言标签、TV/Radio、主题与一键升级。
- `TV-Atlas-1.4.1-linux-x64.AppImage`（375,413,276 bytes，SHA-256 `94DFB4B62032E6A1E486E8BA993977AF61E6CB8522C9A760A2C1AB53AC7CE964`）：Linux x64 AppImage，headless 探针通过（version=1.4.1、Radio 500、主题/升级入口正常）。
- `TV-Atlas-1.4.1-mac-x64.zip`（363,298,193 bytes，SHA-256 `09B9B07B12B3B83C9D5488863E9B4C9AA43885C6F265063E420A0767B2550028`）、`TV-Atlas-1.4.1-mac-arm64.zip`（359,147,357 bytes，SHA-256 `D1A2F9C4ED3FA0CF80B71AE98CE4191639B47F9CE0B859917A3E06A61E07E290`）：macOS Intel / Apple Silicon zip，`unzip -tq` 检查无错误、Info.plist 版本 1.4.1。
1.3.1 本地产物（未签名；历史本地包保留）：

- `release-1.3.1/TV-Atlas-1.3.1-win-x64.exe`（427,073,497 bytes，SHA-256 `5ABAFD456F9575798379244DF2A0068610E4A3EC0732B15BD8751B7D014AB3D7`）：Windows 10/11 x64 便携单文件，含收音机底部独立字幕带、翻译缓存先读/启动热预载。

1.3.0 发布包（未签名，四平台，GitHub Release [`v1.3.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.3.0)）：

- [`TV-Atlas-1.3.0-win-x64.exe`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.3.0/TV-Atlas-1.3.0-win-x64.exe)（427,072,396 bytes，SHA-256 `d7447f8ad8afd155b1fed7358f9c186017058f983a9e73037f8877bb4ad5ff43`）：Windows 10/11 x64 便携单文件，含实时字幕、TV/Radio 双源、字幕/翻译双开关、6 套主题与自定义配色、一键升级。
- [`TV-Atlas-1.3.0-linux-x64.AppImage`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.3.0/TV-Atlas-1.3.0-linux-x64.AppImage)（375,404,999 bytes，SHA-256 `470cc2044b7e53c864051190c2de89f9ab059e6b1b99d8be31a4334f4019a90f`）：Linux x64 AppImage，含 TV/Radio、主题与一键升级（`chmod +x` 后运行；字幕仅 Windows）。
- [`TV-Atlas-1.3.0-mac-x64.zip`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.3.0/TV-Atlas-1.3.0-mac-x64.zip)（363,292,078 bytes，SHA-256 `81ea1f1b3fb00b3673f869ba96a02722e063015ad5519a9ad0e1b8050cfe0899`）、[`TV-Atlas-1.3.0-mac-arm64.zip`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.3.0/TV-Atlas-1.3.0-mac-arm64.zip)（359,141,242 bytes，SHA-256 `f27290afc74ebaebdb6aa841af618d7ba1cc362d6a5c044a4559edf7ebe5023d`）：macOS Intel / Apple Silicon zip，含 TV/Radio、主题与一键升级（字幕仅 Windows）；未签名，首次打开如被 Gatekeeper 拦截请右键打开或 `xattr -cr "/Applications/TV Atlas.app"`。

1.2.12 发布包（未签名，四平台，GitHub Release [`v1.2.12`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.2.12)，release id `489849852`）：

- [`TV-Atlas-1.2.12-win-x64.exe`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.12/TV-Atlas-1.2.12-win-x64.exe)（427,060,146 bytes）：Windows 10/11 x64 便携单文件，含实时字幕、一键升级与旧配置默认模型迁移。
- [`TV-Atlas-1.2.12-linux-x64.AppImage`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.12/TV-Atlas-1.2.12-linux-x64.AppImage)（375,392,686 bytes）：Linux x64 AppImage，含一键升级与旧配置迁移（`chmod +x` 后运行）。
- [`TV-Atlas-1.2.12-mac-x64.zip`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.12/TV-Atlas-1.2.12-mac-x64.zip)（363,280,508 bytes）、[`TV-Atlas-1.2.12-mac-arm64.zip`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.12/TV-Atlas-1.2.12-mac-arm64.zip)（359,129,672 bytes）：macOS Intel / Apple Silicon zip；未签名，首次打开如被 Gatekeeper 拦截请右键打开或 `xattr -cr "/Applications/TV Atlas.app"`。

1.2.11 发布包（未签名，四平台，GitHub Release [`v1.2.11`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.2.11)，release id `489695101`）：

- [`TV-Atlas-1.2.11-win-x64.exe`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.11/TV-Atlas-1.2.11-win-x64.exe)（427,059,819 bytes）：Windows 10/11 x64 便携单文件，含实时字幕与一键升级。
- [`TV-Atlas-1.2.11-linux-x64.AppImage`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.11/TV-Atlas-1.2.11-linux-x64.AppImage)（375,392,705 bytes）：Linux x64 AppImage，含一键升级（需可执行权限 `chmod +x`）。
- [`TV-Atlas-1.2.11-mac-x64.zip`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.11/TV-Atlas-1.2.11-mac-x64.zip)（363,280,231 bytes）、[`TV-Atlas-1.2.11-mac-arm64.zip`](https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.11/TV-Atlas-1.2.11-mac-arm64.zip)（359,129,395 bytes）：macOS Intel / Apple Silicon zip；未签名，首次打开如被 Gatekeeper 拦截请右键打开或 `xattr -cr "/Applications/TV Atlas.app"`。

1.2.10 及更早发布包（未签名，保留在各自 Release）：

1.2.0 发布包（未签名，四平台）：

- `TV-Atlas-1.2.0-win-x64.exe`：Windows 10/11 x64 便携单文件，包含 SenseVoice + Whisper 双引擎与低延迟流式字幕。
- `TV-Atlas-1.2.0-linux-x64.AppImage`：Linux x64 AppImage。
- `TV-Atlas-1.2.0-mac-x64.zip`、`TV-Atlas-1.2.0-mac-arm64.zip`：macOS Intel / Apple Silicon zip。
- 历史 1.1.3 四平台包保留在旧 Release：
  - `TV-Atlas-1.1.3-win-x64.exe`、`TV-Atlas-1.1.3-linux-x64.AppImage`、`TV-Atlas-1.1.3-mac-x64.zip`、`TV-Atlas-1.1.3-mac-arm64.zip`。
- Linux AppImage 首次运行如提示权限，可执行 `chmod +x TV-Atlas-1.2.0-linux-x64.AppImage`；macOS 首次打开如被 Gatekeeper 拦截，可执行 `xattr -cr "/Applications/TV Atlas.app"` 或右键选择「打开」。

### Web 版（Docker Compose）

```bash
docker compose up -d --build
# 浏览器访问 http://localhost:7094
```

- 容器名 `tv-atlas`，默认仅映射本机 `127.0.0.1:7094`（供反向代理/SSH 隧道访问）；数据卷 `./data:/data`（频道目录缓存）。
- 可选环境变量 `FAMELACK_DATA_ROOT` 覆盖数据镜像顺序（逗号分隔）。
- **鉴权（1.16.0）**：设置 `TV_ATLAS_TOKEN` 后除 `/api/health` 外全站需要认证，支持浏览器 Basic（用户名 `TV_ATLAS_AUTH_USER`，默认 `tv-atlas`，密码为 token）或 `Authorization: Bearer <token>`。示例：
  ```bash
  TV_ATLAS_TOKEN=your-strong-token docker compose up -d
  ```
  局域网直接对外提供服务时，请把 `docker-compose.yml` 的端口映射改为 `0.0.0.0:7094:7094` 并务必设置 `TV_ATLAS_TOKEN`；不要在未鉴权状态下暴露到不可信网络。
- **CORS（1.16.0）**：默认关闭（不返回通配 `Access-Control-Allow-Origin`）。仅当显式设置 `TV_ATLAS_CORS_ORIGIN`（如 `https://tv.example.com` 或 `*`）时才启用并校验 Origin。
- **健康检查**：`GET /api/health` 公开但仅返回 `{ok, version, authRequired}`；`POST` 请求体上限 64KB（超限返回 413）。
- Web 版仅提供地球仪、频道浏览与播放，不包含桌面端的 YouTube 登录窗口和实时字幕。

## 项目结构

```text
main.js                       Electron 主进程：窗口、托盘、YouTube 登录、本地流/台标中继、字幕 IPC
artwork-proxy.js              台标代理与磁盘缓存：SSRF/公网 DNS 固定、重定向/超时/大小/尺寸/格式校验（1.5.0）
preload.js                    预加载脚本：window.tvAtlas / window.TA 桥接 API
login-preload.js              YouTube 登录窗口的隐私/UA 伪装脚本
subtitle.js                   字幕引擎：配置校验、VAD、双引擎调度、LocalAgreement、流式翻译
subtitle-export.js            字幕记录导出纯函数（TXT / CSV / SRT，1.2.10）
updater.js                    GitHub Release 检查/版本比较/资产选择/流式下载与 SHA-256 校验（1.2.11）
.github/workflows/build-release.yml  Windows/Linux/macOS 多平台构建与可选 Release 上传（1.2.11）
translation-cache-store.js    翻译缓存：内存 LRU + SQLite 持久化 KV + 可选 Redis（1.2.4+）
translation-dictionary.js     内置短语包 / 术语表 / 短句近似匹配，命中即本地返回（1.2.6+）
smart-turn.js                 Smart Turn v3.2 ONNX 语义断句检测器（懒加载，失败回退文本规则，1.2.8+）
dictionary/phrases.jsonl      内置短语包（自整理 MIT，825 条 ja/ko/en 高频套话，1.2.7）
tools/build-dictionary-pack.js 短语包构建与校验工具（TSV/JSONL → JSONL）
subtitle-sensevoice-worker.js SenseVoice 子进程：sherpa-onnx int8 增量/最终解码（1.2.0+）
subtitle-whisper-worker.js     Whisper 子进程：本地 ONNX 模型加载、语言检测、整句转写
renderer/
  index.html / styles.css     主界面、滚动字幕带、字幕设置弹窗
  app.js                      地球仪交互、频道列表、播放控制、字幕采集与滚动字幕 UI
  globe.js / model.js         地球仪绘制与频道数据模型
  web-bridge.js               Web 版与桌面端统一桥接层
  icons.js / vendor/hls.*     图标与 HLS 播放库
  assets/                     地图数据、国家搜索索引及其 NOTICE
server/
  core.js                     共享数据核心：Famelack/Radio 抓取、缓存与归一化、HLS 中继、SSRF 防护、/artwork 路由
  server.js                   Web 版 HTTP 宿主（1.16.0：可测试工厂、默认 loopback、可选 Basic/Bearer 鉴权、默认关闭 CORS、安全头与 64KB 请求体上限）
tools/
  fetch-whisper-model.js      下载 Whisper ONNX 模型文件
  fetch-sensevoice-model.js   下载 SenseVoice int8 模型文件
  fetch-smart-turn-model.js   下载 Smart Turn v3.2 int8 模型并校验（1.2.8+）
  make-icon.js                生成应用图标
whisper/models/               本地 Whisper 模型目录（Git 忽略，由 npm run model:fetch:whisper 获取）
sensevoice/models/            本地 SenseVoice 模型目录（Git 忽略，由 npm run model:fetch:sensevoice 获取）
smart-turn/models/            本地 Smart Turn 模型目录（Git 忽略，由 npm run model:fetch:smart-turn 获取）
licenses/                     第三方模型许可全文（FunASR Model License v1.1、Smart Turn BSD-2-Clause）
docs/wiki/                    版本化技术 Wiki（架构、选型调研、演进、测试发布、Release Notes）
HANDOFF.md                    维护者交接文档
Dockerfile / docker-compose.yml
LICENSE                       本项目 MIT 许可证（保留上游版权声明）
LICENSE-upstream-MIT.txt      上游原始 MIT 许可证全文
THIRD_PARTY_NOTICES.md        第三方组件与数据来源说明
```

## 实现说明

- 字幕音频管线：渲染层通过 `navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })` 获取系统回环音频（Electron 主进程 `setDisplayMediaRequestHandler` 返回 Windows `loopback` 音频源），丢弃视频轨后用 `AudioContext({ sampleRate: 16000 })` 转成 16 kHz 单声道 Int16 PCM，经 IPC 发往主进程。
- 主进程按 32ms 帧做能量 VAD。1.2.8 默认（SenseVoice 实时模式）：预卷 4 帧、最短语音 180ms、基础静音端点 280ms、单句软上限 3.4 秒（明确未完成且持续续接时可延至 5.2 秒，超长切分保留最后约 160ms 重叠帧避免句尾丢字）；每约 280ms 且累计语音达到 420ms 后，把当前语音前缀发给 SenseVoice 子进程做部分解码；连续两次部分结果取最长公共前缀（LocalAgreement，英文截到完整单词边界）作为稳定前缀；仅当最长/最新假设是强完整句（句末标点或日/韩终结形式，且非续接词结尾）且已有 ≥256ms 静音时才提前触发最终解码；否则在 280ms 停顿后评估完整度，未完成最长续等 900ms、不确定最长 600ms 或 Smart Turn ≥0.5，完整但弱结尾仅在 Smart Turn <0.35 时延长；Smart Turn v3.2（输入末尾最多 8s 音频、220ms 预算、失败回退文本规则）作为语义端点信号；语音恢复可清除 pending 跨短停顿合并；句末发起最终解码时并行做投机翻译，文本一致则复用；最终解码结果覆盖修正。默认 `previewMode=early` 下，无标点的 CJK 稳定前缀达到 4 个单位时先发一次草稿预览译文，句末覆盖。
- 双引擎子进程：`subtitle-sensevoice-worker.js` 与 `subtitle-whisper-worker.js` 均由主进程通过 `child_process.fork`（`serialization: 'advanced'`）启动，随应用启动与退出。**关键发现**：两个原生库各自携带不同版本的 `onnxruntime.dll`，在同进程内同时加载会导致第二个 worker 加载失败（`The operating system cannot run %1`）；因此两个引擎必须进程隔离。
- 翻译缓存（1.2.4，1.2.8 治理升级）：`translation-cache-store.js` 提供三层实现——内存 LRU 512 条、SQLite（`node:sqlite`，`<dataDir>/translation-cache.sqlite`，WAL、`synchronous=NORMAL`、`busy_timeout=3000`，`translation_cache` 表含 `key` 主键、`source_norm`、原文、译文、模型、接口、目标语言、提示词版本、创建/最近命中时间与命中次数；默认 30 天 TTL、最多 50,000 条、50MB 文件+WAL+SHM，每 64 次写入维护；损坏文件及 `-wal`/`-shm` 改名为 `.corrupt-<时间戳>` 保留不自动删除；`node:sqlite` 不可用回退内存）以及可选 Redis（`ioredis`，key=`tvatlas:tr:v1:`+sha256(缓存key)，值存译文并带 `EX` TTL，单次命令超时 180ms，失败后 30 秒内跳过并回退内存+本地 SQLite；Redis 模式同时写本地 SQLite 兜底）。查找顺序 memory → Redis（仅 Redis 模式）→ SQLite；key=`v3|zh-Hans|p2|baseUrl(去尾斜杠)|model|g<术语表内容哈希>|NFKC+小写+去空白标点归一化原文`（1.2.10 起提示词版本 p2，旧 p1 行自然失效不主动删除），并校验 `source_norm` 防碰撞。只缓存成功且非空译文；草稿 partial 只内存 LRU（`memoryOnly`）、归一化长度 <4 不落盘，speculative/partial 复用为 final 时补写最终 key；同 key 并发请求单飞合并；无术语表时 v3 未命中会按旧 v2 key 读透 SQLite/Redis 并异步迁移写入 v3。部分/最终缓存查询为异步并带会话/epoch 过期校验；`resetSession` 不清缓存，`stop()` 关闭连接。注意：SQLite 文件包含识别原文与译文，可选“仅内存”或在设置中清空。1.3.1 起句末投机翻译同样先查 KV 缓存再决定是否请求 LLM，启动时将最近至多 512 条 SQLite 热条目预载入内存 LRU（日志 `translation cache preloaded entries=...`）。
- 翻译（1.2.10 更新）：OpenAI 兼容 `/chat/completions`，Hy-MT3 官方单轮 user 指令（无 system prompt，A/B 验证后不发送上一句上下文消息）、`stream:true`、`temperature:0.7`、`top_p:0.6`、`top_k:20`、`repetition_penalty:1.05`、`max_tokens` 动态 `clamp(128–512, len*2+48/64)`、`chat_template_kwargs:{enable_thinking:false}`；含术语表占位符时在指令里要求原样保留 `⟦Gn⟧`；SSE `delta.content` 增量清洗后上屏；部分翻译先取稳定前缀中已闭合的完整分句（末尾自动句号不单独作为分句，长句 ≥12 英文/数字词或 ≥24 CJK 才兜底整段预览），`early` 模式对无标点 CJK 稳定前缀 ≥4 单位发一次草稿预览（每 utterance 最多一次，英文不早草稿，事件带 `provisional`）；再按新增门槛（英文首发 ≥2 词、CJK 首发 ≥4 单位；后续新增 ≥2 英文/数字词或 ≥3 CJK 单位）门控；旧部分请求已出内容且新前缀达标（旧请求 ≥120ms）时取消旧流并发最新前缀；应用内持久化翻译结果缓存（1.2.4 引入，1.2.8 治理：内存 LRU 512 + SQLite 默认 / 可选 Redis；key=`v3|zh-Hans|p2|baseUrl|model|g<术语表哈希>|NFKC归一化原文`，草稿只进内存、归一化 <4 字不落盘、同 key 并发单飞、无术语表时读透旧 v2 行并迁移），部分/最终命中直接复用（0 请求）；句末先做中文直通与缓存检查，并等待/复用并行投机翻译结果（文本一致时 `translate final speculative reused`，否则取消并走常规最终翻译/部分复用）；超时 15 秒，失败时保留原文并展示错误原因；噪声/失败临时行通过 `subtitle-result {discard:true}` 清理。中文/粤语按字符占比判定为直通，不调用翻译接口。真正的 LLM KV cache 由 LM Studio/llama.cpp 服务端管理，OpenAI 接口不可直接控制；应用层结果缓存等价消除重复翻译请求。
- 字幕体验与悬浮窗（1.2.10）：渲染层记录每句起止毫秒并累积会话历史（停止后保留，新会话清空，最多 2000 条），设置页显示首字幕/首译文/已记录句数；导出由主进程弹出保存对话框，`subtitle-export.js` 生成 CSV（UTF-8 BOM）/SRT/TXT；悬浮字幕窗是独立透明无边框 `BrowserWindow`（`alwaysOnTop`、`skipTaskbar`、`showInactive`、位置尺寸持久化到 `state.settings.overlayBounds`），渲染层约 30ms 节流推送最近 2 行，主进程经 `overlay:update` 转发给 `renderer/overlay.html`，整卡可拖拽，字号/透明度由设置控制；悬浮窗默认关闭，退出时销毁。
- 识别引擎选择：`auto`（默认，中/英/日/韩/粤走 SenseVoice，其余语言回退 Whisper）、`realtime`（强制 SenseVoice）、`accurate`（强制 Whisper）；某个引擎加载失败时启动采集会自动回退到另一个就绪引擎。
- 1.3.1 验证：单测 **81/81**（新增 `warm()` 预载测试）；真实 SenseVoice + 假 OpenAI 流式服务 e2e：首轮 3 次请求，重启同 dataDir 新引擎预载 2 条（`translation cache preloaded entries=2 memory=2 layer=sqlite`），第二轮新增请求 1 次、`translate speculative cache hit` 1 次、`translate final cache hit` 2 次（`E2E_SPEC_CACHE_PASS`）；Windows 1.3.1 便携包探针 `version=1.3.1`、Radio 500、搜索 jazz 160、`Jazz24` readyState=3、`overlapPx=0`、`captionsActive=true`、`chipDisplay=none`、`consoleErrors=[]`（证据 `release-1.3.1/verify/win-1.3.1-portable-radio.{png,log}`、`release-1.3.1/verify/linux-1.3.1-headless.{png,log}`）；详见 [`docs/wiki/releases/v1.3.1.md`](docs/wiki/releases/v1.3.1.md)。
- 1.2.0 验证（本机 Windows 10 x64，开发测试）：真实 `test_wavs_zh.wav`（5.6s）首个部分字幕约 1.25s 出现，稳定前缀与流式译文约 2–3.5s 增量上屏，句末最终结果约 0.6s 内覆盖修正；`test_wavs_en.wav`（7.15s）部分字幕约 1.7s 出现、流式译文逐 token 上屏、最终 Whisper 回退与流式翻译均通过；打包版 `win-unpacked` / 单文件便携 exe 探针验证结果见 [`docs/wiki/releases/v1.2.0.md`](docs/wiki/releases/v1.2.0.md)。
- 1.1.x 的历史功能与验证结论保留在 [`docs/wiki/releases/v1.1.3.md`](docs/wiki/releases/v1.1.3.md)；1.2.0 已构建 Windows x64、Linux x64 与 macOS x64 / arm64 发布包，实时字幕仅在 Windows 启用（多平台构建与验证记录见 [`docs/wiki/04-testing-and-release.md`](docs/wiki/04-testing-and-release.md)）。
- 1.2.2 验证（本机 LM Studio + `hy-mt2-1.8b` + 真实 SenseVoice）：7.15s 英文样例翻译请求由约 10 次降至 7 次、单请求首内容 25–46ms / 总耗时 37–125ms；注入 1000ms 流式卡顿后 `translate partial supersede` 正常替换旧请求且旧译文未回写覆盖；日文样例 5 次请求；音乐/语音集成 7 项回归通过；1.2.2 便携 exe 干净 profile 探针 exit=0、双引擎 ready；详见 [`docs/wiki/releases/v1.2.2.md`](docs/wiki/releases/v1.2.2.md) 与 [`docs/wiki/05-iteration-log.md`](docs/wiki/05-iteration-log.md)。
- 默认翻译配置迁移（1.2.12）：`subtitle.js` 的 `SUBTITLE_CONFIG_VERSION = 2` 与 `migrateLegacySubtitleDefaults()` 在配置缺少 `defaultsVersion` 或版本 `<2` 时，只把历史默认模型 `hy-mt2-1.8b` / `qwen3-4b-instruct-2507`（trim + 小写比较）映射为 `hy-mt3-1.8b` 并写入 `defaultsVersion: 2`；其他自定义模型原样保留，迁移后用户在设置中手动保存 `hy-mt2-1.8b` 也会因版本已是 2 而保留。`main.js` 的 `loadState()` 在 `sanitizeSubtitleConfig` 之前调用迁移函数，旧 `127.0.0.1:1234/v1` 地址迁移继续由 sanitize 完成；缓存 key 含模型名，旧模型缓存不复用也不主动删除。
- 1.2.12 验证：单测 **74/74**（新增 1 条默认模型/版本迁移测试）；Windows 1.2.12 便携包旧配置迁移探针 exit=0（`127.0.0.1` + `hy-mt2-1.8b` 启动后变为 `192.168.0.3` + `hy-mt3-1.8b` + `defaultsVersion:2`，设置弹窗显示一致；手动保存 `hy-mt2-1.8b` 后保留且版本为 2）；干净 profile 探针显示默认 `hy-mt3-1.8b` / `192.168.0.3:1234/v1` / `defaultsVersion:2`；Linux AppImage headless 迁移探针 exit=0 且 `state.json` 一致；macOS x64/arm64 zip 完整性、架构、Info.plist 版本与 `app.asar` 检查通过。详见 [`docs/wiki/releases/v1.2.12.md`](docs/wiki/releases/v1.2.12.md) 与 [`docs/wiki/05-iteration-log.md`](docs/wiki/05-iteration-log.md)。
- GitHub 一键升级（1.2.11）：`updater.js` 负责 GitHub Release API/Atom 检查、semver 比较、平台资产映射（`TV-Atlas-<版本>-win-x64.exe` / `linux-x64.AppImage` / `mac-x64|arm64.zip`）、URL 白名单与 `.part` 流式下载 + SHA-256 校验；`main.js` 维护更新状态机并通过 IPC 广播进度；Windows 由 PowerShell helper 等待旧进程退出后启动新版便携 exe，Linux 由 bash helper 备份 `.bak-<版本>-<时间戳>` 后替换 AppImage 并重启，macOS 用 `ditto` 解压替换 `.app`（不可写/AppTranslocation 回退手动安装）。更新日志写 `<userData>/updates/upgrade.log`。
- 1.2.11 验证：单测 **73/73**（新增 `tests/updater.test.js` 10 条，覆盖 semver、平台映射、资产选择、API/Atom 回退、URL 白名单、下载进度/SHA-256/复用与失败清理）；Windows 1.2.11 便携包干净 profile 探针 exit=0（`version=1.2.11`、更新弹窗打开、GitHub API 检查成功返回最新 `v1.2.10` 且提示当前版本更高）；模拟可用更新状态确认红点/Release notes/升级按钮；Linux 1.2.11 AppImage headless 探针 exit=0（`version=1.2.11`、平台 Linux x64、API 检查成功）；macOS x64/arm64 zip `unzip -t` 通过、Info.plist 版本 `1.2.11`、主程序架构分别为 x86_64/arm64、app.asar 含 `updater.js`。详见 [`docs/wiki/releases/v1.2.11.md`](docs/wiki/releases/v1.2.11.md) 与 [`docs/wiki/05-iteration-log.md`](docs/wiki/05-iteration-log.md)。
- 1.2.10 验证（本机 LM Studio `192.168.0.3:1234/v1` + `hy-mt3-1.8b` + 真实 SenseVoice）：单测 **63/63**（新增默认模型/地址迁移/官方 prompt 参数/占位符指令/悬浮窗配置/字幕导出测试）；真实 e2e 韩语 `ko_live.wav` 首译文 1284ms、final 4117/8262/8331ms、requests=6、SQLite 2 条；日语 `test_wavs_ja.wav` 首译文 1701ms、final 5194/7084ms、requests=5；持久化缓存 cold 6 请求 → warm 4 请求/2 条磁盘命中/累计 2 命中/0 写入；1.2.10 便携包干净 profile 探针 `version=1.2.10`、默认模型/地址与弹窗一致、`subtitleTest` ok 98ms、双 ASR + Smart Turn ready、悬浮窗启用/同步/关闭状态正确、空记录导出提示正常；详见 [`docs/wiki/releases/v1.2.10.md`](docs/wiki/releases/v1.2.10.md) 与 [`docs/wiki/05-iteration-log.md`](docs/wiki/05-iteration-log.md)。
- 1.2.9 验证：单测 **58/58**（新增默认翻译模型与旧配置缺省补齐测试）；干净 profile 便携 exe 探针确认 `config.model="hy-mt2-1.8b"`、设置弹窗模型输入框默认值 `hy-mt2-1.8b`；真实 LM Studio `hy-mt2-1.8b` 默认配置翻译调用通过；详情见 [`docs/wiki/releases/v1.2.9.md`](docs/wiki/releases/v1.2.9.md) 与 [`docs/wiki/05-iteration-log.md`](docs/wiki/05-iteration-log.md)。
- 1.2.8 验证（本机 LM Studio + `hy-mt2-1.8b` + 真实 SenseVoice + Smart Turn v3.2 int8）：单测 57/57；音乐/语音集成 7/7；真实 e2e 日文 `pack_ja` 3 句最终全部短语包 exact（1976/4553/6927ms）、英文 `pack_en` 4 句全 exact 且 requests=0（1602/4002/6186/8678ms）、韩语 `ko_live` 3 句 4105/7915/8090ms（短尾句 `silence_turn` turn=0.99）；同音频双会话持久化缓存 cold 6 请求 → warm 4 请求/2 条磁盘命中/累计命中 2 次/0 写入；预置 v2 旧缓存样本升级后命中旧译文并自动迁移 v3；1.2.8 便携 exe 干净 profile 探针 exit=0、`version=1.2.8`、双引擎与 Smart Turn ready、缓存状态文案含“磁盘累计命中 / 语义断句 Smart Turn 已就绪”；详见 [`docs/wiki/releases/v1.2.8.md`](docs/wiki/releases/v1.2.8.md) 与 [`docs/wiki/05-iteration-log.md`](docs/wiki/05-iteration-log.md)。
- 1.2.5 验证（本机 LM Studio + `hy-mt2-1.8b` + 真实 SenseVoice）：单测 33/33（原 29 条回归 + 新增 4 条预览门控/投机复用/previewMode/参数测试）；音乐/语音集成 7/7；日文 e2e 首条译文 4485→1690ms（-62%）、最终 4383/7054ms、4 请求（2 草稿 + 2 投机全复用），韩语首条译文 4000→1374ms（-66%）、最终 4071/7787/7834ms、6 请求（2 草稿 + 2 投机未复用 + 2 最终），最终译文与 1.2.4 一致；`clause` 模式与英文回归正常；1.2.5 便携 exe 干净 profile 探针 exit=0、`version=1.2.5`、双引擎 ready、默认 `previewMode=early`、预览下拉选项 `early/clause`；详见 [`docs/wiki/releases/v1.2.5.md`](docs/wiki/releases/v1.2.5.md) 与 [`docs/wiki/05-iteration-log.md`](docs/wiki/05-iteration-log.md)。
- 1.2.4 验证（本机 LM Studio + `hy-mt2-1.8b` + 真实 SenseVoice）：单测 29/29（新增 11 条缓存 store 测试）；Electron 45 内置 Node 24 验证 SQLite 重启命中与 `ioredis` 可加载；真实 `ioredis` 不可达时首次查询 127ms 内回退本地 SQLite；重启新引擎实例重播同一英文 wav 翻译请求 0 次、2 条 SQLite 命中；清空缓存移除 2 条；1.2.4 便携 exe 干净 profile 探针 exit=0、`version=1.2.4`、双引擎 ready、默认 `cacheBackend=sqlite`/空 Redis、字幕弹窗新增缓存控件及清空按钮正常；详见 [`docs/wiki/releases/v1.2.4.md`](docs/wiki/releases/v1.2.4.md) 与 [`docs/wiki/05-iteration-log.md`](docs/wiki/05-iteration-log.md)。
- 1.2.3 验证（本机 LM Studio + `hy-mt2-1.8b` + 真实 SenseVoice）：单测 18/18；7.15s 英文样例翻译请求 7→2 次、最终译文无半句错译（`部落首领召唤了那个男孩。` / `并给了他50枚金币。`），第二句在静音 256ms / 句长 2848ms 时提前收句；日文样例请求 5→3 次、首句静音 224ms / 句长 1920ms 提前收句；同一会话播放两遍英文 wav，首轮 2 次请求、次轮第一句命中 `translate final cache hit`（0 请求）；音乐/语音集成 7 项 PASS；1.2.3 便携 exe 干净 profile 探针 exit=0、`version=1.2.3`、双引擎 ready、默认配置干净；详见 [`docs/wiki/releases/v1.2.3.md`](docs/wiki/releases/v1.2.3.md) 与 [`docs/wiki/05-iteration-log.md`](docs/wiki/05-iteration-log.md)。

## 开源协议与致谢

- 本项目采用 **MIT License**，完整文本见 [`LICENSE`](LICENSE)。
- 上游 [omarchy-tv-atlas](https://github.com/dincercelik/omarchy-tv-atlas)（Copyright (c) 2026 Dincer Celik）与 [omarchy-radio-atlas](https://github.com/AksharP5/omarchy-radio-atlas)（Copyright (c) 2026 Akshar Patel）均为 MIT 许可；上游原始许可全文保留在 [`LICENSE-upstream-MIT.txt`](LICENSE-upstream-MIT.txt)。
- 频道数据来自 Famelack（MIT），但**不覆盖**其指向的第三方直播流；地图数据来自 Natural Earth（公共领域）；国家搜索名称来源见 `renderer/assets/NOTICE.md`。
- 运行时与打包组件（Electron、@huggingface/transformers、ONNX Runtime、sherpa-onnx、sharp、hls.js、Whisper base ONNX 模型、SenseVoiceSmall 模型、Smart Turn v3.2 ONNX 模型等）的许可与数据说明详见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)；FunASR 模型许可全文见 [`licenses/FunASR-MODEL_LICENSE.txt`](licenses/FunASR-MODEL_LICENSE.txt)，Smart Turn 模型 BSD-2-Clause 全文见 [`licenses/Smart-Turn-BSD-2-Clause.txt`](licenses/Smart-Turn-BSD-2-Clause.txt)。
- 本项目为非官方扩展版；`TV Atlas` 名称仅用于说明来源与兼容性，不代表原作者官方发布。
