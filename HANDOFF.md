# HANDOFF — TV Atlas Extended 维护交接

最后更新：2026-12-29（1.12.0 已发布 GitHub Release；完成渲染器拆分、Windows 内置 ASR 自检与脱敏诊断、SSRF/重定向安全加固与回归测试，并清理远端旧镜像与历史构建产物）

### 当前版本：1.12.0（已发布 GitHub Release）
- 背景：按 2026-12-29「TV Atlas 每日上游与同类项目巡检」P1 建议实施——拆分 `renderer/app.js`、为 Windows 内置 ASR 增加自检与脱敏诊断包、补齐安全回归测试；同步清理 50 主机旧构建镜像与历史产物；保留全部 1.7.x–1.11.0 功能。
- 本轮变更（源码见 `docs/wiki/releases/v1.12.0.md`）：
  - **渲染器拆分**：新增 `renderer/subtitle-diagnostics.js`（UMD `TVSubtitleDiagnostics`：外部/内置结果脱敏、摘要格式化、ASR 诊断、字幕/TTS 缓存统计）、`renderer/custom-source.js`（UMD `TVCustomSource`：`createCustomSourceController(ctx)` 迁出自定义 M3U/XMLTV EPG/流拨测）、`renderer/view-helpers.js`（UMD `TVViewHelpers`：`radioGlowColor`、`playerStatusText`、`countryDisplayParts`、`describeMediaError`、`CONTROL_SECTIONS`、`buildHelpHtml`）；`renderer/index.html` 在 `subtitle-style.js` 后、`tts-player.js`/`app.js` 前加载；`app.js` 从 5,159 行/223,877B 降至 4,473 行/199,249B。
  - **内置 ASR 自检**：`subtitle.js` 新增常量与 `makeBuiltinSelfTestTone`/`inspectModelFileList`/`classifyBuiltinProbeError`；`createSubtitleEngine` 支持 `platform`/`probeBuiltinWorker`/`probeSmartTurn`/`builtinModelFiles` 注入与 `builtinSelfTestInFlight`；新增 `builtinModelFilesReport()`、`runIsolatedBuiltinProbe(kind,pcm,timeoutMs)`（独立 fork worker 捕 stderr）、`normalizeBuiltinProbe`、`formatBuiltinSummary`、`runSmartTurnProbe`、`runBuiltinSelfTest`、`testBuiltinAsr`。非 Windows 返回 `unsupported`；Windows 检查 SenseVoice（模型文件+独立 worker）、Whisper（独立 worker）、Smart Turn（当前进程 load/predict），模型缺失返回 `model_missing`。
  - **IPC 与 UI**：`main.js` 新增 `ipcMain.handle('subtitle:test-builtin-asr')`，`preload.js` 暴露 `subtitleTestBuiltinAsr`；`renderer/index.html` 新增共享工具行 `#subtitleAsrToolsRow`、`#subtitleBuiltinAsrTestBtn`（「内置 ASR 自检」）、`#subtitleCopyAsrDiagBtn`（「复制 ASR 诊断」）、`#subtitleBuiltinAsrHint`、`#subtitleBuiltinAsrResult`、`#subtitleAsrDiagStatus`；`app.js` 新增按钮绑定、`lastBuiltinAsrTestResult`、`testBuiltinAsrSettings`、`collectAsrDiagnostics`、`copyAsrDiagnostics` 与调试 API `lastBuiltinAsrTest/testBuiltinAsr/asrDiagnostics/collectAsrDiagnostics/copyAsrDiagnostics`。
  - **安全加固与测试**：`network-guard.js` 新增共享 `parseIPv4/isPublicIPv4/parseIPv6/isPublicIPv6/isPublicIp` 并导出 `isPublicIp/isPublicIPv4/isPublicIPv6`；IPv6 仅允许 `2000::/3` 公网单播，封禁 IPv4-mapped/translated、IPv4-compatible、6to4、NAT64、Teredo/`2001::/23`、文档、ULA/link-local/site-local/multicast；`stream-probe.js` 改共享判定并在 URL 校验前归一化尾点主机名、拒绝 `localhost.`/`.local.`/`.internal.`/`.home.arpa.`；`artwork-proxy.js` 改用共享 `isPublicIp` 并新增仅测试用 `requestImpl` 注入；新增 `tests/v1120-security.test.js` 8 条、`tests/v1120-features.test.js` 7 条；`tools/electron-smoke.js`、`tools/verify-package.js`、`package.json` `lint:syntax` 与版本 1.12.0 同步更新。
- 产物：`release-1.12.0/` 四平台发布包（旧 `release-1.2.0`–`release-1.11.0` 全部保留，不覆盖）：
  - `TV-Atlas-1.12.0-win-x64.exe` 427,748,938 bytes，SHA-256 `7C2DCEB7A6478532E8D49F5D343E1D2CEC52493CE8F0CE7EBFA071F96A5364E8`
  - `TV-Atlas-1.12.0-linux-x64.AppImage` 145,404,655 bytes，SHA-256 `68DA915C1BB0215BE2AFA6C92CA6A1AAC03555065FC6287A820E654501605947`
  - `TV-Atlas-1.12.0-mac-x64.zip` 139,934,056 bytes，SHA-256 `7FBF130E018EF30EAC0E27CCB14FD265DCA09589E4CEB472109B079A780FC46A`
  - `TV-Atlas-1.12.0-mac-arm64.zip` 135,783,220 bytes，SHA-256 `60163078D32323633D95C2131DB7B42BAEC155E1D269338CEE13CC31CE9F0509`
- 验证：`npm run lint:syntax` 通过；Windows Node 22 `npm test` **151 pass / 0 fail / 0 skipped**；`npm audit --omit=dev --registry=https://registry.npmjs.org` **0 vulnerabilities**；源码与打包版（`dist\win-unpacked\TV Atlas.exe`）`tools/electron-smoke.js` 均 `ok:true`、`exceptions:[]`（三个新模块加载为 object、API 为 function、内置自检/自定义源按钮为 true）；`tools/verify-package.js` `ok:true`（version 1.12.0、692 files、2,260,916 bytes、无模型）；真实模型内置 ASR 自检 `ok:true, passed:3, total:3, ms:6197`（SenseVoice 2255ms/解码 65ms、Whisper 3769ms/解码 1913ms、Smart Turn 167ms/概率 0.0715）；UI 探针 `probe-1.12.0-ui.js` `ok:true`、`exceptions:[]`（点击自检后 3/3 通过 4951ms、诊断 `builtinOk:true`/`leaksPath:false`/`leaksAbsolute:false`、复制状态成功、自定义源弹窗正常、`window.__tvAtlas.diagnostics` 为 function）；截图 `verify-1.12.0-subtitle-asr-tools.png` 目视正常；Linux Docker `node:22-slim`（`/tmp/tv120-build/proj-1.12.0`，`npm ci --ignore-scripts`）`npm test` **150 pass / 0 fail / 1 skipped**（共 151 条），AppImage 与 macOS x64/arm64 zip 构建成功；三份 `app.asar` 均 821 files、版本 1.12.0、`plistVersion=1.12.0`、必需模块检查全 true、`hasSmokeProbe:false`、`modelEntries:0`；macOS zip `unzip -tq` 无错误；四平台本地下载 SHA-256 与远端一致。
- 远端清理：已按清单删除 50 主机 Docker 旧镜像 `node:20-slim`（ID `9da6b4e352d0`，约 200MB，无容器使用）与 `/tmp/tv120-build/` 下 `proj-1.8.0`–`proj-1.11.0`（约 7.3GB）及对应旧源码包/脚本/日志/asar 校验文件；保留 `node:22-slim`、`proj-1.12.0`、v1.12.0 源码包/脚本/日志/校验 JSON 及其他项目全部镜像；未执行全局 prune；根分区已用 31G→24G（可用 29G→36G）。
- 发布：源码提交 `7dd7226b153ad68d62af717c5b3fd7fc5ed9e6af` 已推送 `main`；GitHub Release `v1.12.0` 已发布（元数据见发布结果记录）；CI 状态见发布说明。
- 未做/限制/TODO：Linux/macOS 按需字幕模型下载/删除与真机采集验收；外置 ASR 真实局域网服务验收；TTS 流式首包/延迟基准；2×2 多画面；Windows/macOS 签名/公证；Linux/macOS 体积（sharp libvips）裁剪；`renderer/app.js` 继续拆分；旧版本与本地产物全部保留。

### 上一发布版本：1.11.0（已发布 GitHub Release）
- 背景：延续 v1.10.0 后按 TODO「字幕显示模式/样式实时预览」完成体验迭代，并完成四平台构建、验证与正式发布；保留全部 1.7.x–1.10.0 功能。
- 本轮变更（源码见 `docs/wiki/releases/v1.11.0.md`）：
  - **字幕样式配置**：`subtitle.js` `DEFAULT_SUBTITLE_CONFIG` 新增 `inlineFontSize:15`、`subtitleBackgroundOpacity:0`、`subtitleOutline:0`、`subtitleMaxLines:2`；`sanitizeSubtitleConfig` 清洗（字号 12–32 取整、背景不透明度 0–0.9 两位小数、描边 0–4 半步进、行数 1–3 取整）并支持旧配置 fallback。
  - **共享样式模块**：新增 `renderer/subtitle-style.js`（UMD：`DEFAULTS`/`normalize`/`inlineVars`/`overlayVars`/`previewModel`/`applyVars`）；内置字幕通过 `--sub-font-size`、`--sub-bg-opacity`、`--sub-outline`、`--sub-line-clamp`、`--sub-max-height` 应用样式，悬浮窗通过 `--overlay-outline`、`--overlay-line-clamp` 同步描边与行数。
  - **设置弹窗**：`renderer/index.html` 新增 4 控件（内置字号 12–32、背景不透明度 0–90%、描边 0–4 步进 0.5、最多行数 1/2/3 行）、复用真实字幕样式的实时预览框、预览 meta 与「恢复默认样式」；`renderer/app.js` 完成回填/预览/保存/事件（`input`+`change`）/实时应用；`renderer/styles.css` 适配内置字幕、expanded 视图与预览框；`main.js` `overlayRenderConfig()` 增加 `outline`/`maxLines`，`renderer/overlay.html`/`renderer/overlay.js` 同步悬浮字幕窗。
  - **测试与探针**：新增 `tests/v1110-features.test.js` 6 条；`tools/electron-smoke.js` 增加 `subtitleStyleModule/subtitleStyleApi/subtitleStylePreview/subtitleStyleControls` 检查；UI 探针 `probe-1.11.0-ui.js` 验证实时预览计算样式、悬浮窗模式、恢复默认、保存回填与实时变量；`lint:syntax` 增加 `renderer/subtitle-style.js`；`package.json` 升至 1.11.0。
- 产物：`release-1.11.0/` 四平台发布包（旧 `release-1.2.0`–`release-1.10.0` 全部保留，不覆盖）：
  - `TV-Atlas-1.11.0-win-x64.exe` 427,740,514 bytes，SHA-256 `9C266073B1C76D41233B448D27DABECD975251C0B8FB8185DD48F26BE3C11B1E`
  - `TV-Atlas-1.11.0-linux-x64.AppImage` 145,396,317 bytes，SHA-256 `85F4CF3A53C98CEACA3DFE1AE647A461B89A0F67256173E3F4B0AFD786F1639E`
  - `TV-Atlas-1.11.0-mac-x64.zip` 139,925,429 bytes，SHA-256 `9F50D4E575FCB1A0E8FFB3AE39941A89A65F5EC75D0A1B473EE3A0CBDB15BFCA`
  - `TV-Atlas-1.11.0-mac-arm64.zip` 135,774,593 bytes，SHA-256 `B1F95CA2B443555678AFE0D82B1AE65BD24E685BE50D1416A24A4AEB3EA0579C`
- 验证：`npm run lint:syntax` 通过；Windows Node 22 `npm test` **136 pass / 0 fail**；`npm audit --omit=dev --registry=https://registry.npmjs.org` **0 vulnerabilities**；源码与打包版（`dist\win-unpacked\TV Atlas.exe`）`tools/electron-smoke.js` 均 `ok:true`、`failures:[]`、`exceptions:[]`（`subtitleStyleModule=object`、`subtitleStyleApi=function`、`subtitleStylePreview=true`、`subtitleStyleControls=true`）；`tools/verify-package.js` `ok:true`（version 1.11.0、689 files、2,230,030 bytes、无模型）；UI 探针 `probe-1.11.0-ui.js` `ok:true`、`exceptions:[]`（初始 15/0/0/2；预览 24px/40%/2px/3 行计算样式；悬浮窗 30px/70%/隐藏原文；重置；保存 20px/30%/1.5px/3 行重开回填；`#subtitleOverlay` 实时变量 `20px/0.3/1.5px/3/184px`）；Linux Docker `node:22-slim`（`/tmp/tv120-build/proj-1.11.0`，`npm ci --ignore-scripts`）`npm test` **135 pass / 0 fail / 1 skipped**，AppImage 与 macOS 两 zip 构建成功；三份 `app.asar` 均 818 files、版本 1.11.0、含 `renderer/subtitle-style.js`、`modelEntries=0`、无 electron-smoke；macOS zip `unzip -tq` 无错误、Info.plist 1.11.0；四平台本地 SHA-256 与远端一致。
- 发布：源码提交 `c3138f9fba866f46f85bfa75d51f000cb34358da` 已推送 `main`；GitHub Release `v1.11.0` 已发布（release id `500254240`，tag 指向上述提交，发布时间 `2026-12-28T02:23:51Z`，发布页 <https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.11.0>）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows asset id `955717390`、Linux `955727222`、macOS x64 `955730405`、macOS arm64 `955733100`；GitHub Actions CI run `52209106154`（head `c3138f9`）5/5 jobs success；旧 Release 与旧产物全部保留。
- 构建环境：复用既有 `node:22-slim` 镜像（`ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`）；未删除旧镜像/旧目录，未全局 prune；`/tmp/tv120-build/proj-1.11.0`、v1.11 源码包/脚本及旧 `proj-1.8.0`–`proj-1.10.0` 保留，清理待用户确认。
- 未做/限制/TODO：Linux/macOS 按需字幕模型下载/删除与真机采集验收；外置 ASR 真实局域网服务验收；TTS 流式首包/延迟基准；2×2 多画面；Windows/macOS 签名/公证；Linux/macOS 体积（sharp libvips）裁剪；`renderer/app.js` 继续拆分；远端旧构建目录/Docker 镜像清理待用户确认。

### 上一候选版本：1.10.0（未单独发布，已包含在 1.11.0 中）
- 背景：按 2026-12-28 巡检日报推荐的 B/C 项实施——外置 ASR 测试连接/诊断增强、台标统一代理缓存与全 URL 入口安全、同频道多线路与 Regional 状态、CI 三平台探针与 Windows 打包校验；保留全部 1.7.x–1.9.0 功能。
- 本轮变更（源码见 `docs/wiki/releases/v1.10.0.md`）：
  - **外置 ASR 诊断**：`subtitle.js` 模块级 `externalAsrEndpoint/validateExternalAsrEndpoint/classifyAsrHttpStatus/networkErrorDetail/makeAsrError`；`transcribeExternalPcm` 支持 `fetchImpl`/返回 `{text,language,meta}`；`testExternalAsr` 支持 100–60000ms 超时与结构化结果（errorKind: config/auth/endpoint/payload/rate_limit/server/http/timeout/network/response，hint、httpStatus、contentType、requestBytes/responseBytes、emptyTranscript、authConfigured，endpoint/错误脱敏）；字幕弹窗新增「复制 ASR 诊断」按钮与提示行；debug API 新增 `asrDiagnostics/copyAsrDiagnostics/lastAsrTest/stationSources/playbackSource`。
  - **台标代理缓存治理**：`artwork-proxy.js` 64MB/500 条 LRU（`cacheStats/pruneCache`）、同 href single-flight、失败回退 stale cache；Web bridge 补 `artworkUrl`；`artworkSrc` 强制经代理（无接口 fail-closed）；列表行 `.row-logo` 台标与播放器统一走代理，失效自动隐藏；列表缓存 key 加入 Regional 计数。
  - **全 URL 安全校验**：`server/core.js` `cleanHttpUrl` 用于 Famelack/Radio 目录；`renderer/library-tools.js` `safeHttpUrl` 增加 ≤2048/空白控制符反斜杠/hostname 校验与 `MAX_MIRRORS=6`；`main.js` 新增 `sanitizeStationMirrors`（去重、排除主 URL、最多 6 条）。
  - **多线路与回退**：`parseM3u` 按 tvg-id/名称合并同频道不同 URL 到 `mirrors`；`normalizeRows` 收集 streams 后续最多 6 条，`normalizeRadioRows` 将不同原始 url 放入 mirrors；`stationSources` 最多 1+6；`startPlayback` 支持 `sourceIndex/failover`，`handleStreamError` 自动切下一线路，全部失败提示「所有 N 条线路均失败」；列表行「· N 线路」、播放器「线路 i/N」。
  - **Regional 状态**：`stream-probe.js` `isRegionRestrictedStatus(403/451)` 与结果 `regionRestricted/regionHint`；`source-health.js` `markRegional/countRegional`、失败记录带 regional 不改冷却、成功清零、持久化保留；HLS fatal error 取状态码，直连失败异步 `radioProbe` 二次诊断；行内/源健康度/拨测/诊断快照显示 Regional；CSS 警示色 `.station-row.regional`。
  - **CI 与打包校验**：`.github/workflows/ci.yml` test 矩阵三平台跑 `tools/electron-smoke.js`（Linux xvfb），新增 `package-windows` job（占位模型目录 → `electron-builder --win --dir --x64` → `verify-package.js` → 打包版 smoke）；新增无依赖 asar 校验 `tools/verify-package.js`；`tools/electron-smoke.js` 新增 4 项 API/按钮检查；新增 `tests/v1100-features.test.js` 8 条；`package.json` 升至 1.10.0。
- 产物：`release-1.10.0/` 四平台候选包（旧 `release-1.2.0`–`release-1.9.0` 全部保留，不覆盖）：
  - `TV-Atlas-1.10.0-win-x64.exe` 427,737,189 bytes，SHA-256 `1A533EA6E235119320874A1B6B73E209AF8CFEE14EC94E3E7BC0F4F3DCB69B4C`
  - `TV-Atlas-1.10.0-linux-x64.AppImage` 145,392,293 bytes，SHA-256 `4FA4E063474A288CD38D5356E5EECB5E64E153A83E2B95A252136C64D4C398BB`
  - `TV-Atlas-1.10.0-mac-x64.zip` 139,922,109 bytes，SHA-256 `5D206DA0AF06B99C332FB77463A7B6B8EACC204C9DA375942649EB70AB8651C5`
  - `TV-Atlas-1.10.0-mac-arm64.zip` 135,771,273 bytes，SHA-256 `1B745B9FFEDA2A4666F1844D16D2A71AE9D3BD14854FFEB5F746453B5A3E07B3`
- 验证：`npm run lint:syntax` 通过；Windows Node 22 `npm test` **130 pass / 0 fail**；`npm audit --omit=dev --registry=https://registry.npmjs.org` **0 vulnerabilities**；源码与打包版（`dist\win-unpacked\TV Atlas.exe`）`tools/electron-smoke.js` 均 `ok:true`、`failures:[]`、`exceptions:[]`（`asrDiagBtn=true`、`asrDiagApi/stationSourcesApi/regionalHealthApi=function`）；`tools/verify-package.js` `ok:true`（version 1.10.0、688 files、无模型）；Linux Docker `node:22-slim`（`/tmp/tv120-build/proj-1.10.0`，`npm ci --ignore-scripts`）`npm test` **129 pass / 0 fail / 1 skipped**，AppImage 与 macOS 两 zip 构建成功；三份 `app.asar` 均 817 files、版本 1.10.0、含 `network-guard.js`/`renderer/url-safety.js`/`renderer/source-health.js`/`renderer/tv-utils.js`/`renderer/web-bridge.js`、`modelEntries=0`、无 electron-smoke；macOS zip `unzip -tq` 无错误、Info.plist 1.10.0；四平台本地 SHA-256 与远端一致。
- 构建环境：复用既有 `node:22-slim` 镜像；远端首次 AppImage 因 GitHub 下载 `7zip-linux-x64.tar.gz` 超时停滞，使用 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/` 重跑完成；未删除旧镜像/旧目录，未全局 prune。`/tmp/tv120-build/proj-1.10.0`、v1.10 源码包/脚本及旧 `proj-1.8.0`、`proj-1.9.0` 保留，清理待用户确认。
- 未做/限制/TODO：本候选后已包含在 v1.11.0 中并随 v1.11.0 发布；CI `package-windows` 已在 GitHub Actions 首跑通过（run `52206379784`，5/5 jobs success：Dependency audit、三平台 Test、Windows Package + asar smoke）；外置 ASR 真实局域网服务与 Linux/macOS 真机采集验收；Linux/macOS 按需字幕模型下载/删除；TTS 流式首包/延迟基准；2×2 多画面；字幕显示模式/样式实时预览（已在 1.11.0 完成）；签名/公证；Linux/macOS 体积裁剪；`renderer/app.js` 继续拆分；远端旧构建目录/Docker 镜像清理待用户确认。

### 上一发布版本：1.9.0（已发布 GitHub Release）
- 背景：按 2026-12-27「TV Atlas 每日上游与同类项目巡检」日报 P1 建议，用户回复「按你的建议更新」后实施「URL 凭据脱敏 + 按主机限流/429·503 退避 + DNS pinning 收尾」，并补测试与打包验证。
- 本轮变更（源码见 `docs/wiki/releases/v1.9.0.md`）：
  - **URL 凭据脱敏**：新增共享模块 `renderer/url-safety.js`（`redactUrl`/`redactText`，最长 320 字符；清空 userinfo、query 替换 `?…`、去 hash；解析失败正则兜底）。自定义源状态/错误/最终地址/导入标签、EPG 状态与错误、拨测结果、`__tvAtlas.customState()`、诊断 JSON 全部脱敏；`main.js` 调试 console 日志接入 `redactText`；可编辑输入框与持久化 `epgUrl`/频道地址保留原值。自定义源弹窗新增「复制脱敏诊断信息」按钮与提示行（版本、平台、EPG 脱敏状态、前 5 个自定义频道、健康度统计）。
  - **按主机限流与 429/503 退避**：新增 `network-guard.js`（每主机并发/启动间隔/冷却队列、`parseRetryAfterMs` 150ms–8s、`pinnedRequest`）。`stream-probe.js` 共享限流每主机 2 并发/250ms/200 条，429/503 按 `Retry-After` 或 400→800ms 退避最多重试 2 次并冷却；`server/core.js` 的 `/stream` 每主机 6 并发/300 条，429/503 仅冷却不自动重试；UA 更新为 `TV-Atlas/1.9`。
  - **DNS pinning 收尾**：`assertPublicHost` 与 `resolvePublicHost` 返回规范化地址列表；`pinnedRequest` 通过自定义 `lookup` 把 TCP 连接固定到预校验地址，重定向逐跳重新校验（最多 4 跳），保留桌面 VPN fake-IP 放行；固定请求使用独立连接、HTTP/1.1 与 identity 编码。
  - **测试与工具**：新增 `tests/v190-features.test.js` 6 条；修复 v180 XMLTV 单测硬编码日期（改相对当前时间）；`package.json` 升 1.9.0，`lint:syntax`/`build.files` 纳入新模块；`tools/electron-smoke.js` 新增 `TVUrlSafety`/`copyDiagBtn` 检查。
- 产物：`release-1.9.0/` 四平台包（旧 `release-1.2.0`–`release-1.8.0` 全部保留，不覆盖）：
  - `TV-Atlas-1.9.0-win-x64.exe` 427,730,190 bytes，SHA-256 `8661DEC4DD5F65E056E55BDA01FD4AAA27893FBA2E7F85559014D4BE3EB01E4B`
  - `TV-Atlas-1.9.0-linux-x64.AppImage` 145,384,042 bytes，SHA-256 `AD9CD9FFB4E3665F18C8EC9730C0C5DE2C0AEB71907B6292F28936CFFA2C6EA7`
  - `TV-Atlas-1.9.0-mac-x64.zip` 139,915,181 bytes，SHA-256 `BFA65933DD9E72DC9FA246E10F9D7B72DACF46690ECAE69D0EC065BDC5DA161B`
  - `TV-Atlas-1.9.0-mac-arm64.zip` 135,764,345 bytes，SHA-256 `D1EC6EC90FFAFC1079A993AEA82873E3013A2A6998E9D932EBF111CFE88FC8AC`
- 发布：GitHub Release `v1.9.0` 已发布（release id `500203128`，tag 指向提交 `9cd186fe3ea609593ef1eeedfd8e33d8578619e7`，发布时间 `2026-12-28T01:16:45Z`）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows asset id `955437263`、Linux `955443259`、macOS x64 `955445786`、macOS arm64 `955448104`；旧 release 与本地旧产物全部保留。发布页：<https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.9.0>。
- 验证：`npm run lint:syntax` 通过；Windows Node 22 `npm test` **122 pass / 0 fail**；`npm audit --omit=dev` **0 vulnerabilities**；Linux Docker `node:22-slim`（全新 `proj-1.9.0`，`npm ci --ignore-scripts`）`npm test` **121 pass / 0 fail / 1 skipped**，AppImage 与 macOS zip 构建成功；`tools/electron-smoke.js` 源码与 `SMOKE_EXE=dist\win-unpacked\TV Atlas.exe` 均 `ok:true`、`failures:[]`、`exceptions:[]`（新增 `copyDiagBtn=true`、`urlSafetyModule=object`、`urlSafetyApi=function`）；UI 探针 `probe-1.9.0-ui.js` `ok:true`、`leak:false`（状态行 `https://example.com/list.m3u?…`，customState 频道/台标 `?…`，诊断 JSON 无 `secret`/`user:pass`；截图 `verify-1.9.0-custom-source.png`）；Linux/macOS 三份 `app.asar` 均 **817 文件**、版本 1.9.0、含 `network-guard.js` 与 `renderer/url-safety.js`、无字幕模型/无 electron-smoke；macOS 两 zip `unzip -tq` 无错误且 `Info.plist=1.9.0`。
- 构建环境：复用远端既有 `node:22-slim` 镜像（未删除旧镜像、未新增悬空镜像、未执行全局 prune）；`/tmp/tv120-build/proj-1.9.0`、v1.9 源码包/脚本、v1.8 旧目录与既有 `gitea`/`pgvector` 悬空镜像保留，清理需用户确认。
- 未做/限制/TODO：Linux/macOS 按需字幕模型下载/删除 UI 与真机采集验收；TTS 流式首包与自动化延迟基准；2×2 多画面；字幕显示模式/样式实时预览；CI 打包产物冒烟；Windows/macOS 签名与公证；Linux/macOS 体积裁剪（sharp libvips）；远端构建目录/脚本与旧镜像清理待用户确认。

### 上一候选版本：1.8.0（保留基线，未发布）
- 背景：按 2026-12-26「TV Atlas 每日上游与同类项目巡检」日报 P0/P1/P2 建议，用户回复「按建议优化」后落地。
- 本轮变更（源码见 `docs/wiki/releases/v1.8.0.md`）：
  - **P0 安全与资源上限**：`stream-probe.js` 流式限长 `fetchPublicText`、`readResponseTextBounded`、补齐保留网段/IPv6/NAT64/非法主机校验；`server/core.js` 播放列表流式限长、安全响应头（`nosniff`、`Referrer-Policy`、CSP sandbox）与 IPv6 校验；`server/server.js` 安全头；`renderer/library-tools.js` M3U 4MB/XMLTV 12MB 上限、拒绝 `<!DOCTYPE`/`<!ENTITY`、数字实体边界保护；`subtitle.js` 外置 ASR 1MB 响应上限 + 30s 超时，测试改发 0.5s 440Hz WAV；`tts-engine.js` WebSocket `maxPayload` 2MB、音频累计 8MB；`artwork-proxy.js` NAT64 IPv6；`package.json` overrides `sharp@^0.35.6`、`tar@^8.2.1`，生产依赖 `npm audit` 0 漏洞（原 3 high）。
  - **P1 可靠性**：新增 `renderer/source-health.js`（失败 2 次进冷却，30 分钟→24 小时→7 天；成功清零；500 条上限；`pickNextPlayable` 跳过冷却；`main.js` 持久化 `state.sourceHealth`；`app.js` 按 attempt token 去重记录成功/失败、列表冷却标记、上一台/下一台跳过、自定义源弹窗统计与「重置源健康度」）；EPG 状态机（idle/loading/ok/empty/error）+ 失败保留旧节目单 + 成功后 60 分钟自动刷新 + `customEpgRefreshBtn` 立即刷新；ASR 看门狗（`watchdogRestartSlot` 终止并重启卡死 worker，5 分钟最多 3 次，成功后清零；`waitForReady` 超时走看门狗）；TTS 播放看门狗（`estimateSpeechTimeoutMs` 5–30s，系统语音与 Edge 共用，超时跳过当前句）。
  - **P2 体验/CI**：双细节地球仪（`countries.json` 1:50m 325,356B + 新增 `countries-world.json` 1:110m 172,771B，各 177 features，上游提交 `c559a6e`，更新 NOTICE）；界面字号 `appearance.uiScale` 100/115/130%（`themeUiScale`、`--ui-scale`）；列表可聚焦与 `aria-activedescendant`、搜索 `aria-label`；外置 ASR 设置协议引导；新增 `tools/electron-smoke.js`（Electron CDP 探针，支持 `SMOKE_EXE`）；`.github/workflows/ci.yml` 新增 Linux xvfb Electron 探针与 `audit` job。
  - **测试**：新增 `tests/v180-features.test.js` 8 条；`package.json` 升 1.8.0 并更新 `lint:syntax`。
- 产物：`release-1.8.0/` 四平台包（旧 `release-1.2.0`–`release-1.7.2` 全部保留，不覆盖）：
  - `TV-Atlas-1.8.0-win-x64.exe` 427,725,316 bytes，SHA-256 `106B8C0436FF4242B504E8A96D1BDA824B7CFA6644836C5A8DBFDBD3385D88FC`
  - `TV-Atlas-1.8.0-linux-x64.AppImage` 145,379,945 bytes，SHA-256 `39ACA8F6E71BBD6006AE5EBBCDB6B61264C82277358CA1D3AA3EB22148905071`
  - `TV-Atlas-1.8.0-mac-x64.zip` 139,910,123 bytes，SHA-256 `0FD1C2FC4678D1F80A215EB6FFD2D6E2D101BE451892C9AD4224896FE9EFCDBC`
  - `TV-Atlas-1.8.0-mac-arm64.zip` 135,759,287 bytes，SHA-256 `366FCF1B688FBFF5D2847CC540446C06D219F1C05CC804443A718FB6EDD450B2`
  - 体积说明：Linux/macOS 较 1.7.2 增加约 12–17MB，主要来自 `sharp@0.35.6` 平台原生 `libvips`（安全升级所致）；Windows 仅 +0.56MB；是否裁剪记 TODO。
- 发布：**尚未提交 git、未推送 GitHub、未创建 Release**；Windows 包在本地 `release-1.8.0/` 与 `dist/`；Linux/macOS 三包已从远端 `192.168.0.50:/tmp/tv120-build/proj-1.8.0/dist/` 下载回本地并通过 `Get-FileHash`/远端 sha256sum 双端复核一致。
- 验证：`npm run lint:syntax` 通过；Windows Node 22 `npm test` **116 pass / 0 fail**；Linux Docker `node:22-slim`（全新 `/tmp/tv120-build/proj-1.8.0`，`npm ci --ignore-scripts`）`npm test` **115 pass / 0 fail / 1 skipped**，AppImage 与 macOS zip 构建成功；`node tools/electron-smoke.js` 源码与 `SMOKE_EXE=dist\win-unpacked\TV Atlas.exe` 均 `ok:true`、`failures:[]`、`exceptions:[]`（`countries=177`、`worldCountries=177`、`sourceHealthModule=object`、`uiScale=1`、EPG 按钮/健康重置/搜索 aria-label/列表 `tabindex="0"`）；UI 探针 `probe-1.8.0-ui.js` `ok:true`（健康状态 0→1 冷却→重置 0；无 EPG 地址刷新中文提示；字号 130% 生效并落盘；截图见 workspace `verify-1.8.0-custom-source.png`、`verify-1.8.0-theme-scale.png`，横向滚动条已修复并重截图确认）；Linux/macOS 三份 `app.asar` 均 815 文件、含 `source-health.js` 与 `countries-world.json`、无字幕模型；macOS 两 zip `unzip -tq` 无错误且 `Info.plist=1.8.0`。
- Docker/构建环境：远端 `/tmp/tv120-build` 已不存在（系统清理），本轮未发现 TV Atlas 旧镜像；存在既有 `gitea/gitea`、`pgvector/pgvector` 悬空镜像（非本项目），按约定未执行全局 prune；远端 `proj-1.8.0` 构建目录与两个核验脚本保留，清理需用户确认。
- 未做/限制/TODO：DNS pinning 与 fetch 解析间 TOCTOU 残余风险；Linux/macOS 按需字幕模型下载/删除 UI 与真机音频采集/外置 ASR 验收；TTS 流式首包边合成边播与自动化延迟基准；2×2 多画面；CI 打包产物冒烟；Windows/macOS 签名与公证；Linux/macOS 体积裁剪（sharp libvips）；清理远端构建目录/脚本与 `gitea`/`pgvector` 悬空镜像待用户确认。字幕/首语音时延面板已存在，但本轮未新增基准测试。

### 上一候选版本：1.7.2（保留基线，未发布）
- 修复（按用户 2026-12-25 截图「原始语言字幕丢了」定位）：`subtitle.js` 新增 `shouldUseSenseLanguageFallback`，在 Whisper 自动语种把日语等误判为 `zh` 时，使用同一段 PCM 已解码的 SenseVoice 结果（`ja/ko/en/yue` 且文本非空）替换文本与语言，再正常走 `zh-Hans` 翻译；不再因 `language=zh` 触达 `isTargetPassThrough` 跳过翻译、悬浮窗再按原文=译文去重而只剩怪异中文。`sessionLanguage` 仅在交叉纠正后或 Whisper 置信度 ≥1.5 时锁定，避免首句低置信误判污染整个会话；Whisper 日志新增 `correctedFrom/conf/sense`。非 `zh` 的 Whisper 结果（es/ca）不覆盖；不增加额外推理请求（SenseVoice 原已用于音乐检测）。
- 产物：`release-1.7.2/` 四平台包（旧 `release-1.2.0`–`release-1.7.1` 全部保留，不覆盖）：
  - `TV-Atlas-1.7.2-win-x64.exe` 427,164,847 bytes，SHA-256 `86399AC9F8DD792AC89D2C00479D7E3B7785D3F309C36B5A562AF724AFABA1AF`
  - `TV-Atlas-1.7.2-linux-x64.AppImage` 128,446,585 bytes，SHA-256 `719C2EF2C0E004BFE96BC165626CB4A64530C1F75B9861C8B4F2E846ABC38501`
  - `TV-Atlas-1.7.2-mac-x64.zip` 123,729,798 bytes，SHA-256 `1064796EF7367DB366BB71B60F5781B9AA04BF5A85DD747507433A0120FB1D00`
  - `TV-Atlas-1.7.2-mac-arm64.zip` 119,578,962 bytes，SHA-256 `FC31D190505BCA4500F09BB61997B074D686BC5B9AD1106331410214FC8F0321`
- 发布：**尚未提交 git、未推送 GitHub、未创建 Release**；构建源码包 `tv-atlas-1.7.2-src.tgz`（远端 `/tmp/tv120-build/proj-1.7.2`，复用 proj-1.7.1 的 node_modules）；远端 Docker 构建前已执行 `docker image prune -f` / `docker builder prune -f`（无新增悬空镜像）。
- 验证：`npm run lint:syntax` 通过；Windows Node 22 `npm test` **108 pass / 0 fail**（v171 测试新增 1 条交叉语种回退）；Linux Docker `node:22-slim` **107 pass / 0 fail / 1 skipped**；Windows 源码与 `dist/win-unpacked` 打包版探针通过（`version=1.7.2`、`failures=[]`、`exceptions=[]`，1.7.1 全部回归项通过）；Linux/macOS `app.asar` 均含 `shouldUseSenseLanguageFallback`、无模型目录，macOS x64/arm64 `Info.plist=1.7.2`。另以 Electron + SenseVoice worker 实测 `test_wavs_ja.wav` 返回 `language=ja`、文本正常；Whisper 对同一清晰样本返回 `ja`（conf 6.98）。
- 未做/限制：交叉回退依赖 SenseVoice 已就绪；若两模型同时将某语言误判为 zh 仍可能直通，可手动设置源语言；1.7.1 其余 TODO 保持（流式首包边合成边播、3B 延迟同步、2×2 多画面、签名/公证、真实 Linux/macOS 采集实测、经授权的临时文件清理）。

### 上一候选版本：1.7.1（保留基线，未发布）
- 功能（在 1.7.0 基础上按用户 2026-12-25 反馈实施）：
  - **播报小开关与门控**：PIP 标题栏新增 `播报 开 / 播报 关` 小开关（与字幕/翻译同样式），仅当 `subtitleActive && subtitleTranslationEnabled` 时可点，否则 disabled 并提示需先开字幕+翻译；关闭字幕/翻译或停播时强制关闭并停播、持久化 `ttsEnabled:false`；设置弹窗 `subtitleTtsEnabled` 复选框同步门控并显示提示；`subtitle.js` 清洗配置时强制 `ttsEnabled = translateEnabled && ...`。
  - **翻译重复词语不重复读**：`renderer/tts-player.js` 新增 `collapseRepeatedSpeech()`（CJK 单字+拉丁词元，折叠重复短语 ≤16 词元/重复词，保留 妈妈/看看，哈哈哈→哈哈；`谢谢谢谢谢谢→谢谢`）；`handleResult`/`prefetchTranslation`/`normalizeSpeechText` 均基于折叠文本，字幕显示不变；跨句相同仍去重。
  - **原声音量调节 + 归零**：设置弹窗 TTS 区域新增 `subtitleOriginalVolume` 滑块（0–100%，实时同步 `S.playerVolume` 并落盘）与 `subtitleOriginalZeroBtn`「原声 0」；播放器控制栏新增紧凑 `volumeZeroBtn`（`0`）；音量 0 时按钮高亮；`setPlayerVolume(>0)` 自动解除静音。
  - **跟读提速**：待播队列改为 latest-wins（`MAX_QUEUE=1`，旧待播直接丢弃）；`prefetchTranslation` 允许在当前句播报/排队时进行（450ms 节流、单请求在途、与当前/排队/上一句去重）。
  - **系统本地 TTS 引擎**：`ttsProvider: 'edge' | 'system'`；设置新增「语音引擎」下拉、系统音色列表（按目标语言过滤）、试听（`testSystemTtsVoice`，`voiceschanged` 刷新）；`tts-player.js` 支持 `speechSynthesis` 分支（语速 `1+rate/100` 限制 0.5–2.0、音量 0–1、切换停播 `cancel`）；Edge 仍走 `tts-engine.js`/`tts-cache-store.js`。当前测试机 Windows 中文系统音色 3 个：Microsoft Huihui（女）、Microsoft Kangkang（男）、Microsoft Yaoyao（女）；SAPI 另有 Microsoft Huihui Desktop（zh-CN 女）与 Microsoft Zira Desktop（en-US 女）。
- 产物：`release-1.7.1/` 四平台包（旧 `release-1.2.0`–`release-1.7.0` 全部保留，不覆盖）：
  - `TV-Atlas-1.7.1-win-x64.exe` 427,164,264 bytes，SHA-256 `0654898EFE473934EBF46A5078EBBC1357616F5CD3AFE7A40EA37BCE161FD25B`
  - `TV-Atlas-1.7.1-linux-x64.AppImage` 128,446,601 bytes，SHA-256 `859A421EF0E00BAE5978609959F6C0460D1173503F20DE8809E8A9D5A5F76E66`
  - `TV-Atlas-1.7.1-mac-x64.zip` 123,729,234 bytes，SHA-256 `EB2BAAEA37F62BAAF0ACA0172CA99BC078DAE5C8B5E9DE369D168CDB2F97D059`
  - `TV-Atlas-1.7.1-mac-arm64.zip` 119,578,398 bytes，SHA-256 `E1B33B2D3CB433C10CF6F12CA5BC45BF8718D4591F8F6E125A6021BDACC58CC9`
- 发布：**尚未提交 git、未推送 GitHub、未创建 Release**；构建源码包 `tv-atlas-1.7.1-src.tgz`（远端 `/tmp/tv120-build/proj-1.7.1`，复用 proj-1.7.0 的 node_modules）。
- Docker 构建约定：本轮 Linux 构建前已执行 `docker image prune -f` / `docker builder prune -f`（回收 0B，无新增悬空镜像）。
- 验证：`npm run lint:syntax` 通过；Windows Node 22 `npm test` **107 pass / 0 fail**（新增 `tests/v171-features.test.js` 4 条，更新 v170 队列/清洗断言）；Linux Docker `node:22-slim` **106 pass / 0 fail / 1 skipped**；Windows 源码与 `dist/win-unpacked` 打包版探针通过（`version=1.7.1`；播报按钮字幕关/翻译关 disabled，双开可切换 `播报 开/关` 且 `ttsState.enabled` 随动；关翻译/关字幕自动关闭并落盘 false；设置引擎 edge/system、系统中文音色 3 个、系统试听成功 Huihui 约 4.8s；原声 35%→0%（state.volume=0、`0` 按钮高亮）→65%；保存 provider=system/ttsEnabled=true；`exceptions=[]`；截图 `verify-1.7.1-tts-settings.png`、`verify-1.7.1-pip-tts-on.png`）。Linux/macOS asar 版本 1.7.1 / 772 文件，含 `pipTtsBtn/volumeZeroBtn/subtitleOriginalZeroBtn/collapseRepeatedSpeech/subtitleTtsGateOpen/subtitleTtsProvider` 与 `ws`、无字幕模型；macOS x64/arm64 Info.plist=1.7.1。
- 未做/限制：流式边合成边播（首包即播）未实现，Edge 仍需整句 MP3 返回后播放；本地系统 TTS 质量取决于系统音色且无缓存；Edge 端点偶发 1006；真实 Linux/macOS 桌面 TTS 音频输出与系统采集未实测。TODO 保持：3B 延迟同步、2×2 多画面、签名/公证、真实系统采集实测、经授权的临时文件清理。

### 上一候选版本：1.7.0（保留基线，未提交/未推送/未发 Release）
- 功能（按用户确认的 1.7.0 方案实施；3B 延迟同步等暂不实现项保持 TODO）：
  - **多语言翻译目标语言**：`subtitle.js` 支持 10 种目标语言（`zh-Hans` 默认、`zh-Hant`、`en`、`ja`、`ko`、`es`、`fr`、`de`、`ru`、`pt`），每语言独立 prompt/术语表 prompt/默认 Edge 音色；缓存 key 升至 v3 并区分目标语言；短语包/术语表仅 `zh-Hans` 启用；直通规则（简中保留中文/粤语直通，繁中永不直通，其他语言 base 匹配直通）；新增配置 `targetLanguage/ttsEnabled/ttsProvider/ttsVoice/ttsRate/ttsVolume`。
  - **翻译重试**：HTTP 429/503 按 `Retry-After`（秒或 HTTP 日期，上限 8s）或指数退避重试最多 2 次，支持 AbortSignal；流式重试清空半截内容。
  - **Edge TTS**：新增 `tts-engine.js`（Sec-MS-GEC v2 token，固定向量 `848A1171…C00305` 对齐）、`tts-cache-store.js`（`userData/tts-cache`，100 MB / 30 天 LRU）、`renderer/tts-player.js`（仅最终译文、跳过音乐/纯标点、连续相同去重、队列 3 条丢最旧、入队即预取、切台/停止/配置变化停播、失败 4s 冷却）；主进程 `tts:voices/synthesize/test/stats/clear-cache` IPC + 设置 UI（开关/音色/语速/音量/试听/缓存状态与清空）。
  - **导出校对**：`subtitle-export.js` 新增 WebVTT，导出对话框支持 vtt；字幕历史编辑器（最近 200 条逐条修改原文/译文或删除，导出仍全量）。
  - **自定义 M3U / XMLTV EPG / 流地址拨测**：`stream-probe.js`（SSRF 防护的流拨测与文本拉取）；`epg:fetch` IPC；`customStations`/`epgUrl` 状态持久化与 `sanitizeStation` 保留 `tvgId/groupTitle/custom`；标题栏「源」面板（URL/粘贴导入 M3U、清除、EPG 加载/刷新、当前频道拨测/自定义 URL 拨测）；播放器信息区 EPG 当前/下一节目行（按 `tvg-id`，启动缓存刷新每 60 分钟）；`cache/epg.json`。
  - **模块化与大列表**：`renderer/tv-utils.js`、`renderer/tts-player.js`、`renderer/library-tools.js` 从 `app.js` 拆出；列表滚动改用 `computeWindow` + rAF 节流 + 窗口 key 复用；`package.json` 升至 1.7.0，新增模块纳入 `build.files` 与 `lint:syntax`。
- 产物：`release-1.7.0/` 下四平台包（旧 `release-1.2.0`–`release-1.6.0` 全部保留，不覆盖）：
  - `TV-Atlas-1.7.0-win-x64.exe` 427,158,785 bytes，SHA-256 `CF02F72FE8DE64ACE0D7A3A02A4279B29D4E7A52567D9531F2BF7E38DBEC3253`
  - `TV-Atlas-1.7.0-linux-x64.AppImage` 128,442,463 bytes，SHA-256 `237182C45E07C1DA369E920D235825DC10334688813B024EF2EE1CD44BC4E11C`
  - `TV-Atlas-1.7.0-mac-x64.zip` 123,724,095 bytes，SHA-256 `C40BD715FA6AD889F90B89CB52E1FE3420AC4413A713760A66CF64887D72BE01`
  - `TV-Atlas-1.7.0-mac-arm64.zip` 119,573,259 bytes，SHA-256 `D0841FF7E2233493E0673B7775AEF984633097EFD917F264F48DA90509F0F72E`
- 发布：**尚未提交 git、未推送 GitHub、未创建 Release**；构建源码包 `tv-atlas-1.7.0-src.tgz`、远端 `/tmp/tv120-build/proj-1.7.0`。
- Docker 构建约定（用户 2026-12-25 要求）：每次 Linux（及 macOS）Docker 构建前先清除旧镜像/悬空镜像与旧构建缓存，再执行构建；删除前先列出待删镜像/缓存清单并经用户确认，禁止误删带标签镜像、运行中容器和数据卷。
- 验证：`npm run lint:syntax` 通过；Windows Node 22 `npm test` **103 pass / 0 fail**（新增 `tests/v170-features.test.js` 13 条）；Linux Docker `node:22-slim` **102 pass / 0 fail / 1 skipped**；Windows 源码与 `dist/win-unpacked` 打包版探针通过（`version=1.7.0`、M3U 导入 1 频道、EPG 当前/下一显示、`https://example.com/` 拨测 HTTP 206、内网拨测被拒绝、10 目标语言、TTS 设置保存重开一致、历史编辑器开合、`tts:voices('ja')=2`、真实 Edge TTS 试听成功 22,032 bytes、`exceptions=[]`；截图 `verify-1.7.0-custom-source.png`、`verify-1.7.0-subtitle-tts.png`）；Linux AppImage `app.asar` 含 6 个新增模块、无模型目录、headless 探针通过（`version=1.7.0`、自定义 M3U 1 频道、EPG 行、内网拨测拒绝、10 语言、TTS 字段可见）；macOS x64/arm64 zip `Info.plist=1.7.0`、`app.asar` 版本 1.7.0 且含新模块与 `ws`、无模型。首次 Windows TTS 试听遇到一次瞬时 1006，重试后成功。
- 未做/限制：Edge TTS 依赖公共 Edge Read-Aloud 端点，偶发 1006 需重试；未在真实 macOS/Linux 桌面验证 TTS 音频输出；1.6.0 尚余限制（Linux/macOS 真实系统音频采集未实测）仍有效。

### 上一版本（本地候选）：1.6.0（保留基线，未提交/未推送/未发 Release）
- Linux/macOS 实验性外置 ASR 采集、GitHub Actions CI、高对比主题与可访问性；四平台候选包在 `release-1.6.0/`（SHA-256 见 `docs/wiki/releases/v1.6.0.md` 与 `docs/wiki/04-testing-and-release.md` §9.2）。
- 1.7.0 已在其基础上完成全部 P2 与新增需求；1.6.0 候选未单独发布。

### 上一版本（已发布）：1.5.0
- 功能：台标/电台图标改走主进程代理缓存（`artwork-proxy.js`，`/artwork` 路由，SSRF/公网 DNS 固定/3 跳重定向/8s 超时/1MiB/1024px/仅 PNG·JPEG·GIF·WebP，7 天磁盘缓存，CSP 收紧）；Linux/macOS 包移除无用字幕模型瘦身约 2/3；外置 ASR 设置新增「测试外置 ASR 连接」按钮；吸收上游 TV Atlas v1.1.0 与 Radio Atlas 近期改动（放大国界清晰度、播放失败原因、目录 TLS 重试、空 `url_resolved` 回退原 URL、无障碍/焦点/减少动画）；`core.js` 版本动态读取；修复 1.4.1 遗留的无效 `package-lock.json`。
- 产物：`release-1.5.0/` 下四平台包：
  - `TV-Atlas-1.5.0-win-x64.exe` 427,085,990 bytes，SHA-256 `40F4F4D2B090908EEE18D08CE4641B7C6EEBCE70DDDF9AB752591004CCEE3F8A`
  - `TV-Atlas-1.5.0-linux-x64.AppImage` 128,368,685 bytes，SHA-256 `39D85426385E2D46F8DFF54B95E1EC08B2F2E3DDB2BF8CF79071E62875102A1E`（较 1.4.1 的 375 MB 大幅瘦身）
  - `TV-Atlas-1.5.0-mac-x64.zip` 123,649,128 bytes，SHA-256 `7A5FA36616EE2FA281BEF6FDC68183E26240CDC571E64947FE8B53D713FC275C`
  - `TV-Atlas-1.5.0-mac-arm64.zip` 119,498,292 bytes，SHA-256 `6A422A74F5F028ACEF44218365FD04ABC11A42CCD7CB39174D4A5F3D7062B1EA`
- 发布：GitHub Release `v1.5.0` 已发布（release id `496753632`，tag 指向提交 `8e741fc141ca26053f3720508f17ba90dc308192`）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows asset id `937524290`、Linux `937533164`、macOS x64 `937535221`、macOS arm64 `937537494`；临时 deploy key 已删除并确认 `DEPLOY_KEYS_REMAIN=0`；旧 release 与本地旧产物全部保留。发布页：<https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.5.0>
- 验证：Node 单测 86 pass / 0 fail（含新增 `tests/artwork-proxy.test.js` 5 条）；Windows 源码与 `win-unpacked` 探针通过（代理台标 200/26259 bytes、Image 288×288、SSRF 403、ASR 测试按钮存在）；Linux AppImage headless 探针 version=1.5.0、radioCount=500、代理台标 288×288、SSRF 403、无模型目录；macOS 两 zip `unzip -tq` 无错、架构 x86_64/arm64、Info.plist=1.5.0、asar 含 artwork-proxy 与 subtitle:test-asr。
- 历史遗留（1.5.0 时）：Linux/macOS 实时字幕需 WebAudio 采集架构（1.6.0 已做实验性外置 ASR 采集）；自定义 M3U/EPG、睡眠定时；安装包代码签名；`vendor-src/` 测试遗留未清理（按数据安全约定未擅自删除）。
