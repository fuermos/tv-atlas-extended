# TV Atlas Extended — 版本化技术 Wiki

本目录是 TV Atlas Extended 的长期技术文档，按主题与版本记录架构、技术选型、调研结论、验证数据与演进过程。发布说明与 README 面向使用者，这里面向维护者和后续版本迭代。

## 阅读顺序

| 文档 | 内容 |
| --- | --- |
| [01-architecture.md](01-architecture.md) | 当前桌面端、Web 版整体架构；1.2.10 字幕管线（Hy-MT3 via LM Studio 官方单轮调用 + 动态 max_tokens）、纯音乐识别、完整分句/尽早草稿预览、句末投机翻译、内存 LRU + SQLite/可选 Redis 持久化缓存（v3 key/p2 + v2 读透迁移）、断句完整度与 Smart Turn 语义端点、内置短语包（825 条）/术语表本地优先查找、会话延迟指标、字幕历史 TXT/CSV/SRT 导出与独立悬浮字幕窗；1.2.11 GitHub Release 更新器（API/Atom 检查、资产映射、SHA-256 校验、三平台安装 helper）与多平台 CI 打包；1.2.12 `defaultsVersion: 2` 历史默认翻译模型一次性迁移 |
| [02-technology-options.md](02-technology-options.md) | 字幕延迟问题的技术选型、GitHub 调研对比、SenseVoice + LocalAgreement + 流式翻译取舍、完整分句/提前收句/持久化 KV 缓存/草稿预览与投机翻译、开源翻译字典/记忆库评估、1.2.8 缓存治理与断句完整度/Smart Turn、1.2.10 Hy-MT3 via LM Studio/官方参数 A/B/默认地址迁移/字幕体验增强取舍、1.2.11 多平台打包与 GitHub 一键升级方案对比（electron-updater / 自研更新器 / 手动下载、Windows portable/Linux AppImage/macOS zip 升级策略、GitHub Actions 矩阵 vs 远端 Docker 交叉构建）、1.2.12 默认模型版本化迁移与手动选择保留策略 |
| [03-evolution.md](03-evolution.md) | 从 Web/Docker 到多平台桌面端、1.1.3 Whisper 字幕、1.2.0 低延迟字幕与四平台包、1.2.1 纯音乐识别、1.2.2 hy-mt2 翻译调度、1.2.3 完整分句与翻译缓存、1.2.4 持久化 KV 缓存、1.2.5 草稿预览与句末投机翻译、1.2.6 短语包与术语表、1.2.7 短语包扩充、1.2.8 缓存治理与语义断句、1.2.9 默认 hy-mt2-1.8b、1.2.10 Hy-MT3/字幕体验、1.2.11 多平台打包与 GitHub 一键升级、1.2.12 旧配置默认模型迁移的演进路线 |
| [04-testing-and-release.md](04-testing-and-release.md) | 音频测试桩、启动探针、打包/发布检查清单、已知限制 |
| [05-iteration-log.md](05-iteration-log.md) | 每轮迭代记录：问题排查、改动、关键取舍、验证、产物与遗留（后续迭代按模板追加） |
| [releases/v1.1.3.md](releases/v1.1.3.md) | 1.1.3：多平台桌面端 + Windows Whisper 实时字幕 |
| [releases/v1.2.0.md](releases/v1.2.0.md) | 1.2.0：SenseVoice 增量识别 + 流式翻译 + 滚动字幕带（Windows），以及 Linux/macOS 多平台桌面包 |
| [releases/v1.2.1.md](releases/v1.2.1.md) | 1.2.1：纯音乐识别只显示“音乐”不翻译，带 BGM 的人声正常翻译（Windows 本地测试构建） |
| [releases/v1.2.2.md](releases/v1.2.2.md) | 1.2.2：hy-mt2 翻译请求门控、流式卡顿 supersede、句末复用、事件去重、噪声 discard（Windows，已发布 GitHub Release） |
| [releases/v1.2.3.md](releases/v1.2.3.md) | 1.2.3：句末提前收句、完整分句翻译、翻译结果 LRU 缓存（Windows 本地测试构建） |
| [releases/v1.2.4.md](releases/v1.2.4.md) | 1.2.4：类 Redis 持久化 KV 翻译缓存（SQLite 默认 + 内存 LRU + 可选 Redis）、命中统计与清空（Windows 本地测试构建） |
| [releases/v1.2.5.md](releases/v1.2.5.md) | 1.2.5：无标点语言尽早草稿预览、256ms 提前收句门槛、句末投机翻译与复用（Windows 本地测试构建） |
| [releases/v1.2.6.md](releases/v1.2.6.md) | 1.2.6：内置短语包 + 术语表 + 短句近似/重复音折叠匹配，翻译链路本地优先（已发布 GitHub Release） |
| [releases/v1.2.7.md](releases/v1.2.7.md) | 1.2.7：内置短语包扩充到 825 条（ja 327 / ko 244 / en 254），短句近似候选上限 600（Windows，已发布 GitHub Release） |
| [releases/v1.2.8.md](releases/v1.2.8.md) | 1.2.8：缓存统计修复/缓存 key v3 与 v2 读透迁移/草稿与碎片不落盘/单飞合并；断句完整度 + Smart Turn v3.2 语义端点（Windows，已发布 GitHub Release） |
| [releases/v1.2.9.md](releases/v1.2.9.md) | 1.2.9：默认翻译模型改为 `hy-mt2-1.8b`，替代早期默认 `qwen3-4b-instruct-2507`（Windows，已发布 GitHub Release） |
| [releases/v1.2.10.md](releases/v1.2.10.md) | 1.2.10：默认接入 LM Studio `hy-mt3-1.8b`（默认 `http://192.168.0.3:1234/v1`）+ 官方单轮 prompt/采样参数/p2 缓存；会话延迟指标、字幕历史 TXT/CSV/SRT 导出、独立置顶悬浮字幕窗（Windows，已发布 GitHub Release） |
| [releases/v1.2.11.md](releases/v1.2.11.md) | 1.2.11：多平台打包（Windows x64 便携 exe、Linux x64 AppImage、macOS x64/arm64 zip）+ 应用内 GitHub Release 检查/下载/SHA-256 校验/一键升级 + GitHub Actions 多平台构建 workflow |
| [releases/v1.2.12.md](releases/v1.2.12.md) | 1.2.12：旧 `state.json` 中历史默认翻译模型（`hy-mt2-1.8b` / `qwen3-4b-instruct-2507`）按 `defaultsVersion: 2` 一次性迁移到 `hy-mt3-1.8b`，自定义模型与迁移后手动选择保留；四平台同步构建发布 |
| [releases/v1.3.0.md](releases/v1.3.0.md) | 1.3.0：整合 Radio Browser 收音机模式与 TV/Radio 切换（含 M3U/PLS 中继解析、收音机字幕复用）；字幕与翻译拆成两个独立开关；6 套主题（午夜/海洋/极光/森林/琥珀/晨光）+ 自定义强调色/背景色；GitHub 同类项目调研与后续改进路线；四平台同步发布 |
| [releases/v1.3.1.md](releases/v1.3.1.md) | 1.3.1：收音机 PiP 底部独立字幕带修复台名遮挡；句末投机翻译先查 KV 缓存；启动将最近 512 条 SQLite 热条目预载入内存 LRU；真实 SenseVoice + 假 LLM e2e 验证重复句第二轮请求 3→1 |
| [releases/v1.5.0.md](releases/v1.5.0.md) | 1.5.0：台标代理缓存、Linux/macOS 瘦身（不含字幕模型）、外置 ASR 连接测试、上游兼容吸收（已发布 GitHub Release） |
| [releases/v1.6.0.md](releases/v1.6.0.md) | 1.6.0：Linux/macOS 实验性系统音频采集 + 外置 ASR、GitHub Actions CI、高对比主题与键盘可访问性 |
| [releases/v1.7.0.md](releases/v1.7.0.md) | 1.7.0：10 种翻译目标语言、Edge TTS 朗读与语料缓存/播放队列、字幕导出校对与历史编辑、自定义 M3U/XMLTV EPG/流拨测、渲染器模块拆分与大列表窗口化 |
| [releases/v1.7.1.md](releases/v1.7.1.md) | 1.7.1：播报小开关门控、翻译重复词不重复读、原声滑块与一键归零、系统本地 TTS、latest-wins 跟读提速 |
| [releases/v1.7.2.md](releases/v1.7.2.md) | 1.7.2：修复 Whisper 日语误判为中文导致原始语言字幕消失与翻译被跳过（SenseVoice 交叉纠正、低置信不锁语种） |
| [releases/v1.8.0.md](releases/v1.8.0.md) | 1.8.0：P0 安全加固（流式限长、SSRF 保留段/IPv6、XMLTV DTD 拒绝、安全头、sharp/tar 漏洞归零）、源健康度阶梯冷却、EPG 状态机与自动刷新、ASR/TTS 看门狗、双细节地图、界面字号与可访问性、Electron 探针与 audit CI（本地候选） |
| [releases/v1.9.0.md](releases/v1.9.0.md) | 1.9.0：URL 凭据脱敏（`url-safety.js`、复制脱敏诊断信息）、按主机限流与 429/503 退避（`network-guard.js`）、DNS pinning 收尾、6 条新单测、Electron 探针扩展（已发布 GitHub Release） |
| [releases/v1.10.0.md](releases/v1.10.0.md) | 1.10.0（未单独发布，已包含在 1.11.0）：外置 ASR 测试连接/诊断与复制诊断、台标统一代理缓存与 64MB/500 条 LRU+single-flight、全 URL 入口安全校验、同频道多线路合并与播放自动回退、Regional 403/451 识别与健康度标记、CI 三平台探针与 `package-windows` 打包校验、`tests/v1100-features.test.js` 8 条 |
| [releases/v1.11.0.md](releases/v1.11.0.md) | 1.11.0（已发布 GitHub Release）：字幕样式设置与实时预览（字号/背景不透明度/描边/最多行数，内置字幕与悬浮字幕窗同步、恢复默认、实时预览）、`renderer/subtitle-style.js`、`tests/v1110-features.test.js` 6 条、四平台包与 sha256 |
| [releases/v1.12.0.md](releases/v1.12.0.md) | 1.12.0（已发布 GitHub Release）：渲染器拆分（`subtitle-diagnostics.js`/`custom-source.js`/`view-helpers.js`）、Windows 内置 ASR 自检与脱敏诊断、共享 IPv4/IPv6 公网判定与重定向安全加固、`tests/v1120-security.test.js` 8 条 + `tests/v1120-features.test.js` 7 条、四平台包与 sha256、远端旧镜像/历史构建产物清理 |
| [releases/v1.13.0.md](releases/v1.13.0.md) | 1.13.0（已发布 GitHub Release）：CI 新增 Linux/macOS 打包校验与本地 mock HLS/direct E2E、`renderer/playback-controller.js` 与 `renderer/subtitle-settings.js` 拆分、`isLikelyPublicStreamUrl` 与直连失败同源代理重试一次、频道右键复制脱敏地址、`tests/v1130-features.test.js` 9 条、四平台包与 sha256 |

## 项目定位与许可

- 上游：[dincercelik/omarchy-tv-atlas](https://github.com/dincercelik/omarchy-tv-atlas)（MIT），其上游为 [AksharP5/omarchy-radio-atlas](https://github.com/AksharP5/omarchy-radio-atlas)（MIT）。
- 本仓库：非官方扩展版 **TV Atlas Extended**，整体以 MIT 许可发布，保留上游版权与许可声明（`LICENSE-upstream-MIT.txt`）。
- 第三方组件与模型许可见仓库根目录 `THIRD_PARTY_NOTICES.md`；SenseVoice/FunASR 模型权重协议全文见 `licenses/FunASR-MODEL_LICENSE.txt`，Smart Turn 模型 BSD-2-Clause 全文见 `licenses/Smart-Turn-BSD-2-Clause.txt`。
- 公开发布仓库：<https://github.com/fuermos/tv-atlas-extended>。内网镜像不写入公开文档，凭据与个人 API Key 一律不进入仓库。

## 当前状态（2026-12-31）

- 当前源码与已发布版本：**1.13.0**（2026-12-31，GitHub Release [`v1.13.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.13.0)，release id `504741103`，tag 指向提交 `19e434b`，CI run `52875915799` 7/7 success）：CI 新增 Linux/macOS 打包校验（`package-unix`）与本地 mock HLS/direct 故障切换 E2E；`renderer/app.js` 拆分出 `playback-controller.js` 与 `subtitle-settings.js`（4,473→3,469 行）；`isLikelyPublicStreamUrl` + 非 HLS 公网直连失败同源 `/stream` 代理重试一次 + 频道右键复制脱敏地址；验证：Windows `npm test` 160 pass / 0 fail、`lint:syntax` 通过、`npm audit --omit=dev` 0 漏洞；源码/打包版 Electron smoke 与 `verify-package.js`（1.13.0、694 files、2,285,426 bytes、无模型）通过；UI 探针 `ok:true`；Linux Docker 159 pass / 0 fail / 1 skipped；四平台包在 `release-1.13.0/`（Windows 427,757,872 / Linux 145,412,703 / macOS x64 139,940,252 / macOS arm64 135,789,416 bytes），三份 asar 695 files、版本 1.13.0、含两个新模块、无字幕模型。详见 [releases/v1.13.0.md](releases/v1.13.0.md)。
- 上一已发布版本：**1.12.0**（2026-12-29，GitHub Release [`v1.12.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.12.0)，release id `501771017`，tag 指向提交 `7dd7226`，CI run `52434123889` 5/5 success）：渲染器拆分（`renderer/subtitle-diagnostics.js`、`renderer/custom-source.js`、`renderer/view-helpers.js`）、Windows 内置 ASR 自检与脱敏诊断、共享 IPv4/IPv6 公网判定与重定向安全加固、安全/功能回归测试；详见 [releases/v1.12.0.md](releases/v1.12.0.md)。
- 上一已发布版本：**1.11.0**（2026-12-28，GitHub Release [`v1.11.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.11.0)，release id `500254240`，tag 指向提交 `c3138f9`）：字幕样式设置与实时预览，并累积包含 1.10.0 的外置 ASR 诊断、台标代理缓存治理、全 URL 安全校验、多线路回退、Regional 标记与 CI 打包校验。详见 [releases/v1.11.0.md](releases/v1.11.0.md)。
- 上一候选版本：**1.10.0**（未单独发布，已包含在 1.11.0；候选包保留在 `release-1.10.0/`，见 [releases/v1.10.0.md](releases/v1.10.0.md)）。
- 上一已发布版本：**1.9.0**（2026-12-28，GitHub Release [`v1.9.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.9.0)，release id `500203128`，tag 指向提交 `9cd186f`）：按巡检日报 P1 建议落地 URL 凭据脱敏、按主机限流与 429/503 退避、DNS pinning 收尾。验证：Windows 122 pass / 0 fail；Linux Docker 121 pass / 0 fail / 1 skipped；Windows 源码/打包版 Electron 探针与 UI 探针通过（`leak=false`）；Linux/macOS asar 817 文件、版本 1.9.0、含新模块、无字幕模型，macOS Info.plist=1.9.0 且 zip 完整；四平台资产已上传且 API digest 与本地一致。详见 [releases/v1.9.0.md](releases/v1.9.0.md)。
- 历史本地候选（已纳入 v1.9.0 发布）：**1.8.0**（P0 安全加固、源健康度阶梯冷却、EPG 自动刷新、ASR/TTS 看门狗、双细节地图、界面字号/可访问性与 CI Electron 探针）；**1.7.2** 修复 Whisper 误判导致原文丢失；**1.6.0–1.7.1** 见各自 release 文档与 [HANDOFF.md](../../HANDOFF.md)。
- 上一独立发布版本：**1.5.0**（GitHub Release [`v1.5.0`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.5.0)）：台标代理缓存、Linux/macOS 瘦身（不含字幕模型）、外置 ASR 连接测试。
- 1.13.0 之后 TODO：外置 ASR 真实局域网服务验收、Linux/macOS 按需字幕模型下载与真机采集验收、TTS 流式首包与延迟基准、2×2 多画面、签名/公证、Linux/macOS 包体积（sharp libvips）裁剪、`renderer/app.js` 继续拆分（当前 3,469 行）；50 主机旧构建目录与旧镜像保留待用户确认。
- 更早版本：**1.3.1**（2026-12-23）：收音机 PiP 改为**底部独立字幕带**（舞台底部留白 124/170px、渐变遮罩、仅当前行最多 2 行、隐藏普通 chip 与重复“翻译中…”），解决字幕遮挡台名；翻译缓存读取补全——`startSpeculativeTranslation()` 先查 KV 缓存，启动 `warm()` 将最近 512 条 SQLite 热条目预载入内存 LRU；真实 SenseVoice + 假 LLM e2e 第二轮请求 3→1，单测 81/81，Windows 1.3.1 便携包探针 `overlapPx=0`。发布元数据待回填。
- 上一版本：**1.3.0**（2026-12-23）：整合 **Radio Browser 收音机模式**（TV/Radio 切换、500 个带地理坐标热门台、国家/搜索/随机/收藏/最近、M3U/PLS/M3U8 中继解析、收音机复用实时字幕）；**字幕 / 翻译双开关**（关闭翻译时仅显示识别原文且不调用翻译模型/短语包/缓存，在途翻译中止）；**6 套主题 + 自定义强调色/背景色**（`state.appearance` 持久化并同步地球仪配色）；同步构建 Windows / Linux / macOS 四平台包。已发布 GitHub Release `v1.3.0`（release id `493855504`，tag 指向 `6591da5`，四平台资产 digest 均与本地一致）；详见 [releases/v1.3.0.md](releases/v1.3.0.md)。
- 1.3.0 验证摘要：单测 **80/80**（74 + 收音机核心 5 + `translateEnabled` 1）；Radio Browser 真实冒烟（`de1` 镜像，world 500 / JP 141 / jazz 161 / random 60）；源码 Electron 与 Windows 便携包探针验证收音机播放（`Jazz24`、`101 SMOOTH JAZZ`）、字幕复用、收藏与模式隔离持久化、6 主题切换与自定义配色持久化、字幕原文模式（关闭翻译时 `translation=""`、不显示“翻译中/失败”、悬浮 payload 去重）、恢复翻译开关；`consoleErrors=[]`。Linux/macOS 交叉构建验证见发布页。
- 上一版本：**1.2.12**（已发布 GitHub Release [`v1.2.12`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.2.12)，release id `489849852`，tag 指向 `e092f20`：修复旧 `state.json` 已保存的历史默认翻译模型未跟随升级的问题，引入 `SUBTITLE_CONFIG_VERSION = 2` 与 `migrateLegacySubtitleDefaults`，旧配置缺 `defaultsVersion` 时一次性把 `hy-mt2-1.8b` / `qwen3-4b-instruct-2507` 映射到 `hy-mt3-1.8b`，自定义模型与迁移后手动选择保留；同步构建 Windows/Linux/macOS 四平台包；实时字幕仍仅 Windows 启用）。
- 1.2.12 验证：单测 **74/74**（新增 1 条默认模型迁移测试）；Windows 1.2.12 便携包旧配置迁移探针 exit=0（旧 `127.0.0.1` + `hy-mt2-1.8b` 启动后迁移为 `192.168.0.3` + `hy-mt3-1.8b` + `defaultsVersion:2`，设置弹窗显示一致；手动改回 `hy-mt2-1.8b` 保存后保留且版本仍为 2）；干净 profile 探针确认默认 `hy-mt3-1.8b` / `192.168.0.3:1234/v1` / `defaultsVersion:2`；Linux AppImage headless 探针迁移后配置/state 一致并截图正常；macOS x64/arm64 zip `unzip -t`、架构、Info.plist 版本与 `app.asar` 内容（更新器/迁移函数/版本 1.2.12）检查通过，详见 [releases/v1.2.12.md](releases/v1.2.12.md)。
- 上一版本：**1.2.11**（GitHub Release [`v1.2.11`](https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.2.11)，release id `489695101`，tag 指向 `66a484c`：恢复 Windows x64 便携 exe、Linux x64 AppImage、macOS x64 / arm64 zip 四平台包，并新增应用内 GitHub Release 检查、下载进度、SHA-256 校验与一键升级（Windows portable / Linux AppImage / macOS zip 各自替换策略）；实时字幕仍仅 Windows 启用）。
- 1.2.11 验证：单测 **73/73**（新增 `tests/updater.test.js` 10 条：semver、平台映射、资产选择、API/Atom 回退、URL 白名单、下载+SHA-256+复用、失败清理）；Windows 便携包干净 profile 探针 exit=0（`version=1.2.11`、平台 Windows x64、更新弹窗/API 检查成功、无更新状态正确）；开发态模拟可用更新确认红点、Release notes、下载并一键升级按钮；Linux AppImage headless 探针 exit=0（`version=1.2.11`、平台 Linux x64、API 检查成功）；macOS x64/arm64 zip 完整性与结构检查通过（`unzip -t`、Info.plist 1.2.11、x86_64/arm64、`app.asar` 含 `updater.js`），详见 [releases/v1.2.11.md](releases/v1.2.11.md)。
- 更早版本：**1.2.10**（GitHub Release `v1.2.10`，Windows x64 便携：默认 `hy-mt3-1.8b` + `192.168.0.3:1234/v1`、官方单轮 prompt/采样参数、p2 缓存、会话延迟指标、字幕历史 TXT/CSV/SRT 导出、独立置顶悬浮字幕窗）；**1.2.9** 为默认翻译模型 `hy-mt2-1.8b`（GitHub Release `v1.2.9`）；**1.2.8** 为缓存统计修复、v3 key + v2 读透迁移、草稿/碎片不落盘、单飞合并、断句完整度 + Smart Turn v3.2 语义端点；**1.2.7** 为内置短语包 825 条（ja 327 / ko 244 / en 254）；**1.2.6** 为内置短语包 + 术语表 + 重复音折叠/短句近似匹配（GitHub Release `v1.2.6`）；**1.2.5** 为无标点语言尽早草稿预览 + 句末投机翻译；**1.2.4** 为持久化类 Redis KV 翻译缓存（SQLite 默认 + 内存 LRU + 可选 Redis）；**1.2.3** 为完整分句翻译/提前收句/内存 LRU；**1.2.2** 已发布 GitHub Release `v1.2.2`；**1.2.0** 为最初四平台发布包。
- 1.2.10 验证：单测 **63/63**（新增默认模型/地址迁移/官方 prompt 参数/占位符指令/overlay 配置/字幕导出测试）；真实 LM Studio 默认配置 `testTranslation` ok 210ms；真实 SenseVoice + `hy-mt3-1.8b` e2e 韩语首译文 1284ms/final 4117/8262/8331ms、日语首译文 1701ms/final 5194/7084ms；持久化缓存 cold 6 请求 → warm 4 请求/2 磁盘命中/累计 2 命中/0 写入；Windows 1.2.10 便携包干净 profile 探针 exit=0（`version=1.2.10`、默认 `hy-mt3-1.8b` + `192.168.0.3:1234/v1`、`subtitleTest` ok 98ms、双 ASR + Smart Turn ready、悬浮窗启用/同步/关闭与空记录导出提示正常）。
- 1.2.9 验证：单测 58/58（新增默认模型/旧配置缺省补齐/自定义模型保留测试）；默认配置真实 LM Studio 冒烟返回 `{ok:true, model:"hy-mt2-1.8b", ms:430, translation:"大家好，欢迎观看直播。"}`；1.2.9 便携 exe 干净 profile 探针通过（`version=1.2.9`、`cfg.model=hy-mt2-1.8b`、`state.config.model=hy-mt2-1.8b`、弹窗输入框值 `hy-mt2-1.8b`、`subtitleTest` ok 499ms、双 ASR + Smart Turn ready）。
- 1.2.8 验证：单测 57/57（新增缓存治理/完整度/端点决策/单飞/Smart Turn 推理等）；Smart Turn 模型真实 wav 概率探针句末显著升高；真实 SenseVoice + `hy-mt2-1.8b` e2e 日文 `pack_ja` 3 句 final 全短语包 exact（1976/4553/6927ms）、英文 `pack_en` 4 句全 exact 且 requests=0（1602/4002/6186/8678ms）、韩语 `ko_live` 3 句 4105/7915/8090ms（尾部短句 `silence_turn` turn=0.99）；双会话持久化 e2e cold 6 请求/2 条落盘 → warm 4 请求/2 条磁盘命中/累计命中 2 次/0 写入；预置 v2 旧缓存升级后命中旧译文并迁移 v3；音乐/语音集成 7/7；1.2.8 便携 exe 干净 profile 探针通过（`version=1.2.8`、双引擎与 Smart Turn ready、缓存状态含“磁盘累计命中 / 语义断句 Smart Turn 已就绪”）。
- 1.2.7 验证：单测 47/47（新增 1 条扩充包抽样与长句近似测试）；短语包校验 `entries=825 duplicates=0 invalid=0`（ja 327 / ko 244 / en 254）；真实 SenseVoice + `hy-mt2-1.8b` e2e 用新增条目组成的日/韩/英音频，最终句全部短语包精确命中（英文 requests=0；日 requests=3、韩 requests=2 均为草稿预览调用）；1.2.7 便携 exe 干净 profile 探针通过（`version=1.2.7`、双引擎 ready、`dictionaryEnabled=true`、`phrases=825, fuzzyCandidates=824, glossary=0`、设置页显示“短语包 825 条”）。
- 1.2.6 验证：单测 46/46（新增 12 条字典测试 + 1 条开关默认值）；短语包校验 155 条、0 重复、0 非法；真实 SenseVoice + `hy-mt2-1.8b` e2e 日文样例 **0 次翻译请求**、三句本地命中、最终 1340/3767/6978ms，韩语样例首条译文 1273ms、仅 1 次被丢弃的请求（第三句经重复音折叠命中）；1.2.6 便携 exe 干净 profile 探针通过（`version=1.2.6`、双引擎 ready、`dictionaryEnabled=true`、`phrases=155`、复选框默认勾选）。
- 1.2.5 验证：单测 33/33（新增 4 条预览门控/投机复用/previewMode/参数测试）；音乐/语音集成 7/7；真实 SenseVoice + `hy-mt2-1.8b` e2e 日文首条译文 4485→1690ms（-62%）、韩语 4000→1374ms（-66%），最终译文与 1.2.4 一致；`clause` 与英文回归正常；1.2.5 便携 exe 干净 profile 探针通过（`version=1.2.5`、默认 `previewMode=early`、预览下拉正常）。
- 1.2.4 验证：单测 29/29（新增 11 条缓存 store 测试）；Electron 45 内置 Node 24 验证 SQLite 跨重启命中与 ioredis 可加载；真实 SenseVoice + `hy-mt2-1.8b` e2e 首轮 2 次请求、重启新实例同音频 0 请求且 2 条 SQLite 命中、清空移除 2 条；真实 ioredis 不可达时 127ms 回退 SQLite；1.2.4 便携 exe 干净 profile 探针通过（含缓存 UI 与清空按钮）。
- 1.2.3 验证：单测 18/18；真实 `hy-mt2-1.8b` 英文请求 7→2、日文 5→3；缓存两轮 e2e 首句命中 `translate final cache hit`；音乐/语音集成 7/7；1.2.3 便携 exe 干净 profile 探针通过。
- 实时字幕目前仅 Windows 启用（依赖 Windows 系统回环音频采集）；1.2.12 的 Linux / macOS 包可正常使用地球仪/频道/播放与 GitHub 一键升级，字幕引擎不启动。
- 后续路线见 [03-evolution.md](03-evolution.md)。