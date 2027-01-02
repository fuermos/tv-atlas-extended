# 05 · 迭代记录（Iteration Log）

本文件按轮次追加维护记录。约定：**每轮迭代先更新 `HANDOFF.md` 当前迭代计划，完成后再追加本文件与本轮 Release 文档**，避免只留口头结论。

## 概览

| 版本 | 日期 | 目标 | 关键改动 | 验证 | 产物/状态 |
| --- | --- | --- | --- | --- | --- |
| 1.0.x | 2026-12 前 | 复刻 Web 版并 Docker 部署 | 地球仪/频道/播放、`server/core.js`、Famelack 缓存、SSRF 防护、`docker-compose.yml` | Docker 访问 `192.168.0.50:7094` | Web 版运行中 |
| 1.0–1.1.2 | 2026-12 | 多平台桌面端 | Electron 桌面壳、托盘/媒体键/主题、YouTube 登录与 Error 153 修复、单文件打包 | 多平台构建 | 历史包保留在 `dist/`、`release-dist/` |
| 1.1.3 | 2026-12 | Windows 实时中文字幕（Whisper 整句） | 系统回环采集、能量 VAD、Whisper base、非流式翻译、单句双语叠加 | 真实 wav 集成测试 | 已发布四平台包；见 [releases/v1.1.3.md](releases/v1.1.3.md) |
| 1.2.0 | 2026-12-18 | 低延迟实时字幕 + 四平台桌面包 | SenseVoice 前缀解码 + LocalAgreement + 流式翻译 + 滚动字幕带；双引擎子进程隔离；Linux/macOS 包补齐 | 真实中/英文 wav 集成、启动探针、Linux headless、macOS 结构检查 | 已发布 GitHub（内网 Gitea 镜像已于 2026-12-18 删除）；见 [releases/v1.2.0.md](releases/v1.2.0.md) |
| 1.2.1 | 2026-12-18 | 纯音乐只显示“音乐”不翻译 | SenseVoice `event` 透传、BGM + 短/噪声文本分类、音乐预览、渲染层音乐行复用、Whisper 分类兜底 | 音乐分类单测 5/5；真实模型 + Whisper 集成 7 项 PASS；便携探针 | Windows 本地测试包（`release-1.2.1/`）；源码已推送 GitHub `main`，未发 Release；见 [releases/v1.2.1.md](releases/v1.2.1.md) |
| 1.2.2 | 2026-12-18 | 本机 LM Studio + `hy-mt2-1.8b` 翻译调度/延迟/稳定性优化 | 部分翻译门控（≥2 英文词 / ≥3 CJK 单位）、已出内容后 abort 旧流并发最新前缀、句末复用、事件去重、噪声 discard、`enable_thinking:false` | 单测 13/13；真实 hy-mt2 英/日 e2e；1000ms 注入卡顿 supersede；音乐集成 7 项回归；便携探针 | 已发布 GitHub Release `v1.2.2`（Windows 本地测试包）；源码在 `main`；见 [releases/v1.2.2.md](releases/v1.2.2.md) |
| 1.2.3 | 2026-12-18 | 减少半句错译、提前收句、相同内容不二次翻译 | 完整分句部分翻译（末尾自动句号不作分句边界）、假句号滞留修复、提前收句（≥224ms 静音）、VAD 280/280、512 条 LRU 翻译结果缓存 | 单测 18/18；真实 hy-mt2 英文请求 7→2、日文 5→3；两轮缓存 e2e 命中；音乐集成 7/7；便携探针 | Windows 本地测试包（`release-1.2.3/`）；源码随文档提交推送 `main`，未发 Release；见 [releases/v1.2.3.md](releases/v1.2.3.md) |
| 1.2.4 | 2026-12-18 | 类 Redis 持久化 KV 翻译缓存（重启仍命中、跨采集会话复用） | 新增 `translation-cache-store.js`：内存 LRU 512 + SQLite 持久化（`node:sqlite`，WAL/TTL/LRU/损坏保留/回退）+ 可选 Redis（ioredis，失败退避回退本地）；key v2；字幕设置缓存模式/Redis/状态/清空；IPC 统计与清空 | 单测 29/29；Electron 45 内置 Node 重启命中；真实 SenseVoice+hy-mt2 重启后 0 请求/2 条 sqlite 命中；真实 ioredis 失败 127ms 回退；便携探针含缓存 UI/清空按钮 | Windows 本地测试包（`release-1.2.4/`）；源码随文档提交推送 `main`，未发 Release；见 [releases/v1.2.4.md](releases/v1.2.4.md) |
| 1.2.5 | 2026-12-18 | 无标点语言字幕翻译延迟优化 | `previewMode=early` 尽早草稿预览（闭合分句优先，CJK ≥4 单位无标点前缀每 utterance 最多一次草稿，英文不早草稿）；提前收句门槛 224→256ms、保留 3400ms 上限；句末投机翻译与复用/取消清理；设置“预览翻译”下拉 | 单测 33/33；音乐/语音集成 7/7；真实 SenseVoice+hy-mt2 日文首译文 4485→1690ms、韩语 4000→1374ms，最终译文与 1.2.4 一致；`clause`/英文回归；便携探针 `version=1.2.5`、默认 `early` | Windows 本地测试包（`release-1.2.5/`）；源码随文档提交推送 `main`，未发 Release；见 [releases/v1.2.5.md](releases/v1.2.5.md) |
| 1.2.6 | 2026-12-18 | 用开源翻译字典/记忆库思路提升翻译效率（高频短语不再调用模型） | 新增 `translation-dictionary.js`（归一化精确 → 唯一源 → 重复音折叠 → ≤24 字符短句近似 ≥0.94）、术语表 `⟦Gn⟧` 占位符保护、内置 `dictionary/phrases.jsonl`（155 条自写套话 ja/ko/en）、`tools/build-dictionary-pack.js` 构建/校验、设置开关 `dictionaryEnabled`、缓存状态显示短语包命中 | 单测 46/46；短语包 155 条 0 重复 0 非法；真实 SenseVoice+hy-mt2 日文样例 0 请求全本地命中（1340/3767/6978ms）、韩语首译文 1273ms 且仅 1 次被丢弃请求；便携与 unpacked 探针 `phrases=155`、复选框默认勾选 | 已发布 GitHub Release `v1.2.6`（release id `487915766`，资产 id `901184585`，418,788,471 bytes，`release-1.2.6/` 本地保留）；见 [releases/v1.2.6.md](releases/v1.2.6.md) |
| 1.2.7 | 2026-12-18 | 扩充内置短语包覆盖更多高频场景 | `dictionary/phrases.jsonl` 155→825 条（ja 327 / ko 244 / en 254，新增 670 条：寒暄/客套/致谢道歉/指令回应/日常问答/新闻播报/天气灾害/YouTube 订阅点赞结束语/广告衔接/体育娱乐）；`FUZZY_MAX_CANDIDATES` 240→600；工具头注释通用化；新增扩充包抽样单测 | 单测 47/47；校验 825 条 0 重复 0 非法；真实 SenseVoice+hy-mt2 新音频日/韩/英最终句全部短语包精确命中（英文 0 请求，日/韩少量草稿预览请求）；便携探针 `version=1.2.7`、`phrases=825`、`fuzzyCandidates=824`、复选框默认勾选 | 已发布 GitHub Release `v1.2.7`（release id `487998884`，tag 指向 `54c5981`，资产 id `901423886`，418,796,562 bytes，`release-1.2.7/` 本地保留）；见 [releases/v1.2.7.md](releases/v1.2.7.md) |
| 1.2.8 | 2026-12-19 | 缓存统计修复与缓存治理；音频断句完整度；Smart Turn v3.2 语义端点 | `getCacheStats` async await 修复恒 0；SQLite 累计命中/命中条目；key v3（NFKC + 术语表哈希）与 v2 读透迁移；草稿 `memoryOnly`、归一化 <4 字不落盘、同 key 单飞；断句完整度 + 自适应静音 280/600/900ms + 软上限 3.4s 延至 5.2s + pending timer 修复；Smart Turn v3.2 int8（220ms 预算，失败回退文本规则）；BSD-2 许可入库随包；弹窗 2 秒刷新 | 单测 57/57；音乐/语音集成 7/7；Smart Turn 真实 wav 概率探针；真实 e2e 日/英 final 全短语包 exact、韩 4105/7915/8090ms（短尾 `silence_turn` 0.99）；双会话缓存 warm 4 请求/2 磁盘命中/累计 2 命中/0 写入；v2 旧缓存迁移 e2e 命中旧译文并写 v3；便携探针 `version=1.2.8`、双引擎 + Smart Turn ready、缓存状态文案更新 | 已发布 GitHub Release `v1.2.8`（427,040,301 bytes，SHA-256 `7A8B6E5C...818E70`，`release-1.2.8/` 本地保留）；旧 1.2.0–1.2.7 产物与 Release 不动；见 [releases/v1.2.8.md](releases/v1.2.8.md) |
| 1.2.9 | 2026-12-19 | 默认翻译模型改为 `hy-mt2-1.8b` | `DEFAULT_SUBTITLE_CONFIG.model` `qwen3-4b-instruct-2507` → `hy-mt2-1.8b`；缺省/空白模型名补新默认、已保存模型名保留；新增默认模型单测；版本号/artifactName/README/wiki 同步；旧 1.2.0–1.2.8 保留 | 单测 58/58；默认配置真实 LM Studio 冒烟 `{ok:true, model:"hy-mt2-1.8b", ms:430}`；1.2.9 便携包干净 profile 探针 `version=1.2.9`、`cfg.model`/`state.config.model`/弹窗输入框均 `hy-mt2-1.8b`、`subtitleTest` ok 499ms、双 ASR + Smart Turn ready | 已发布 GitHub Release `v1.2.9`（release id `489139880`，tag `316105a`，asset id `906233872`，Windows x64 便携包 427,040,296 bytes，SHA-256 `482539B3...3CE988`，`release-1.2.9/` 本地保留）；未构建 Linux/macOS 1.2.9；见 [releases/v1.2.9.md](releases/v1.2.9.md) |
| 1.2.10 | 2026-12-20 | 接入 LM Studio `hy-mt3-1.8b`（默认 `192.168.0.3:1234/v1`）并落地上轮调研改进；字幕延迟可观测/历史导出/独立悬浮窗 | 默认模型/地址切换 + 旧 loopback 迁移；Hy-MT3 官方单轮 prompt + 采样参数（A/B avgFirst/Total 51/198ms）、p2 缓存 key；会话延迟指标、会话字幕历史与 TXT/CSV/SRT 导出（`subtitle-export.js`）；独立置顶透明悬浮窗（可拖拽/字号/透明度/位置持久化，默认关闭） | 单测 63/63；真实 LM Studio + SenseVoice 韩/日 e2e；持久化缓存 cold 6 请求 → warm 4 请求/2 磁盘命中/0 写入；Windows 1.2.10 便携包干净 profile 探针 exit=0（默认值、subtitleTest ok 98ms、双 ASR + Smart Turn ready、悬浮窗状态/导出空提示正常） | 已发布 GitHub Release `v1.2.10`（release id `489636369`，tag 指向 `66b760c`，asset id `908674166`，Windows x64 便携包 427,047,082 bytes，SHA-256 `73B3EE34...DF38DC6`，`release-1.2.10/` 本地保留；旧产物与旧 Release 全部保留）；未构建 Linux/macOS 1.2.10；见 [releases/v1.2.10.md](releases/v1.2.10.md) |
| 1.2.11 | 2026-12-20 | 多系统版本打包 + GitHub 一键升级 | 新增 `updater.js`（semver、平台资产映射、GitHub API/Atom 检查、URL 白名单、`.part` 流式下载与 SHA-256 校验）；`main.js` 更新状态机/UI IPC/三平台替换 helper（Windows PowerShell 启动新便携 exe、Linux 备份 `.bak` 替换 AppImage、macOS ditto 替换 `.app` 或回退手动）；顶部更新按钮/弹窗/红点/托盘与 macOS 菜单入口；`tests/updater.test.js` 10 条；三平台 artifactName 与版本 1.2.11；`.github/workflows/build-release.yml` 多平台构建；恢复 Windows/Linux/macOS 四平台 1.2.11 包 | 单测 73/73；Windows 便携包干净 profile 探针 exit=0（`version=1.2.11`、更新弹窗与 GitHub API 检查成功）；模拟可用更新 UI 验证红点/Release notes/升级按钮；Linux AppImage headless 探针 exit=0（`version=1.2.11`、平台 Linux x64、API 检查成功）；macOS x64/arm64 zip 完整性与 app.asar 结构检查通过 | 已发布 GitHub Release `v1.2.11`（release id `489695101`，tag 指向 `66a484c`，四平台资产：Windows asset id `908975634`、Linux `908981303`、macOS x64 `908989291`、macOS arm64 `908994164`，digest 均与本地一致，`release-1.2.11/` 本地保留；旧产物与旧 Release 全部保留）；见 [releases/v1.2.11.md](releases/v1.2.11.md) |

| 1.2.12 | 2026-12-20 | 旧 `state.json` 默认翻译模型迁移到 `hy-mt3-1.8b` | `subtitle.js` 新增 `SUBTITLE_CONFIG_VERSION = 2`、`LEGACY_DEFAULT_MODELS`（hy-mt2-1.8b / qwen3-4b-instruct-2507）与 `migrateLegacySubtitleDefaults`；`DEFAULT_SUBTITLE_CONFIG`/`sanitizeSubtitleConfig` 保留 `defaultsVersion`；`main.js` `loadState()` 在 sanitize 前迁移；迁移后手动选择保留；新增 1 条迁移单测；版本 1.2.12 + 三平台 artifactName + 四平台包构建 | 单测 74/74（Node 22）；Windows 便携包旧配置迁移探针 exit=0（`127.0.0.1`+`hy-mt2-1.8b` → `192.168.0.3`+`hy-mt3-1.8b`+`defaultsVersion:2`，弹窗显示一致，手动改回 hy-mt2 保存保留）；干净 profile 探针默认值正确；Linux AppImage headless 迁移探针 exit=0 且 state 迁移一致；macOS x64/arm64 zip 完整性/架构/Info.plist/app.asar 内容检查通过 | 四平台 1.2.12 包已构建并本地保留在 `release-1.2.12/`（Windows 427,060,146 bytes、Linux 375,392,686、macOS x64 363,280,508、macOS arm64 359,129,672）；已发布 GitHub Release `v1.2.12`（release id `489849852`，tag 指向 `e092f20`，四平台资产均 `state=uploaded` 且 digest 与本地一致，asset id：Windows `909801792`、Linux `909809497`、macOS x64 `909816672`、macOS arm64 `909824124`）；旧产物与旧 Release 全部保留；见 [releases/v1.2.12.md](releases/v1.2.12.md) |

| 1.3.0 | 2026-12-23 | 双源整合（TV / Radio）+ 字幕/翻译双开关 + 多主题自定义配色（2026-12-23） | 接入 Radio Browser 多镜像/24h 缓存/radio-world/country/search/random、M3U/PLS 中继解析、TV/Radio 切换与独立收藏/最近/缓存、收音机舞台与字幕复用；`translateEnabled` 引擎级门控 + `abortPendingTranslations()` + 双按钮；6 套主题 + 自定义强调色/背景色（`state.appearance` + 地球仪调色板同步）；GitHub 同类项目调研 | 单测 **80/80**；Radio Browser 真实冒烟（500/141/161/60）；源码 + Windows 便携包探针（收音机播放/字幕、主题/自定义色/浅色、翻译关仅原文且无译文、恢复翻译）；Linux AppImage headless（radio 500、dawn、state 落盘）；macOS x64/arm64 zip 完整性 + asar 检查 | 四平台 1.3.0 包本地保留在 `release-1.3.0/`；已发布 GitHub Release `v1.3.0`（release id `493855504`，tag 指向 `6591da53b28e9e78e08292ea7aea18f3e90d34a5`，四资产 asset id `925029377`/`925035415`/`925040866`/`925046068`，digest 均与本地一致）；旧产物与旧 Release 全部保留 |

| 1.3.1 | 2026-12-23 | 收音机 PiP 字幕遮挡修复 + 翻译缓存先读/启动热预载 | Radio PiP 底部独立字幕带（舞台底部 padding 124/170px、渐变遮罩、当前行最多 2 行、隐藏普通 chip 与重复“翻译中…”）；`startSpeculativeTranslation()` 增加 KV 缓存优先查询；SQLite `recent()` + manager `warm()` 启动预载最近 512 条到内存 LRU（日志 `translation cache preloaded`） | 单测 **81/81**；真实 SenseVoice + 假 LLM e2e：首轮 3 请求 → 重启预载 2 条 → 第二轮新增 1 请求、投机缓存命中 1 次、最终缓存命中 2 次（`E2E_SPEC_CACHE_PASS`）；Windows 1.3.1 便携包探针 `version=1.3.1`、`overlapPx=0`、`chipDisplay=none`、`consoleErrors=[]` | Windows 1.3.1 包已构建（427,073,497 bytes，SHA-256 `0D92BBFA...4E972`）；Linux/macOS 与发布元数据待回填；旧产物全部保留 |

| 1.16.0 | 2027-01-02 | Docker Web 安全加固 + 字幕翻译多端点级联/熔断 | `server/server.js` 工厂化/默认 loopback/可选 Basic+Bearer/最小化 health/CORS opt-in/安全头/64KB 上限；Dockerfile 补齐依赖与 compose 收紧；`subtitle.js` 备用端点级联+30s 冷却+流式 SSE 故障切换+日志作用域修复；设置 UI 备用端点输入；`tests/v1160-features.test.js` 6 条 | Windows `npm test` **182 pass / 0 fail**；Linux Docker **181 pass / 1 skipped**；源码/打包版 Electron smoke `ok:true`；Docker 实机鉴权验证通过；四平台 asar/zip 校验通过 | 已发布 GitHub Release `v1.16.0`（release id `507098047`，tag 指向 `5a0f0a5`，CI 7/7 success，四平台资产 digest 一致）；四平台包在 `release-1.16.0/`（Windows 438,660,332 / Linux 156,336,465 / macOS x64 150,793,622 / macOS arm64 146,642,786 bytes）；清理 50 旧构建临时目录与测试镜像；见 [releases/v1.16.0.md](releases/v1.16.0.md) |

## 1.3.0 详细记录（2026-12-23）

### 目标与问题

- 用户要求不再只做原版移植：先 GitHub 调研并给出整体改进方向，实际整合收音机（TV/Radio 可切换，收音机也能字幕/翻译）；随后追加“字幕和翻译做成两个开关”“做几个主题”“整体外观颜色要可以调整”。
- 现状缺口：只有电视单源；字幕与翻译绑定在一个开关中；界面只有深/浅两套主题，无法自定义配色；收音机目录/播放列表解析未接入。

### 调研与选型

- 调研 `4gray/iptvnator`、`sreyassanker/nostuwavzz`、`akhildec24/www-radio`、`segler-alex/radiobrowser-api-rust`、`ivandotv/radio-browser-api`、`ryviuszero/Fast-Sub`、`Zaious/ownvoice-meet`、`msmahdinejad/avorythm`、`MuuCake/LiveCaptions-Translator-Buddy`、`m3ue/m3u-editor`、`ahXN00/OwnTV`、`infinitel8p/Extreme-InfiniTV`（详见 `02-technology-options.md` 第 8 节）。
- 选择 Radio Browser + 多镜像回退 + 24h 目录缓存 + 统一 station 模型；流中继在主进程解析普通 M3U/PLS 首个流，HLS 继续重写；翻译开关做引擎级门控以彻底停止请求；主题用 CSS 变量预设 + 内联自定义变量 + Canvas 调色板同步。

### 落地改动

- 后端 `server/core.js`：版本 1.3.0；`RADIO_UA`/`MAX_RADIO_BYTES`/`DEFAULT_RADIO_MIRRORS`；`radioFetch`/`normalizeRadioRows`/`cachedRadioFetch`；`radio-world`/`radio-more`/`radio-country`/`radio-search`/`radio-random`；`handleStream` 支持 M3U/PLS 302 与 HLS 重写；导出 playlist helpers。
- 桌面与 Web 状态：`main.js`/`web-bridge.js` 增加 `contentMode`、`radioFavorites`、`radioRecent`、`lastRadioStation`、`appearance`；`sanitizeStation` 增加 `kind`；`cachePath` 支持 radio 缓存；`external:open` 允许无 userinfo http/https；`subtitle:set-translation-enabled` IPC + `abortPendingTranslations`。
- 字幕引擎 `subtitle.js`：`translateEnabled` 默认开启/兼容旧配置/可关；`isTranslationEnabled`；预览/投机/最终翻译入口全部门控；关闭时当前句原文回退；`getStatus().translationEnabled`。
- 渲染层：TV/Radio 切换器、独立源缓存库、模式切换竞态保护、收音机舞台/台标/FM 回退/均衡器/收藏最近、收音机经 `/stream` 代理；字幕与翻译双按钮、关闭翻译时原文大号主字幕/音乐单行/悬浮窗去重；主题弹窗 6 预设 + 强调色/背景色自定义 + 自动明暗与地图派生 + `state.appearance` 持久化；台标 `no-referrer`。
- 测试与文档：`tests/radio-core.test.js` 5 条 + `translateEnabled` 单测 1 条；HANDOFF/README/wiki 架构、选型、演进、测试、迭代记录与 `releases/v1.3.0.md`。

### 验证摘要

- `node --test`：**80/80 PASS**（Windows Node 22）。
- Radio Browser 真实冒烟：`de1` 镜像；`radio-world` 500（首条 Classic Vinyl HD US，约 2.9s）、`radio-country JP` 141、`radio-search jazz` 161、`radio-random` 60。
- 源码 `probe-radio-1.3.0.js`：Radio 500/搜索 161/播放 `Jazz24` 本地 relay/舞台/收藏最近与模式隔离/字幕可启动/无 console error。
- 源码 + 便携包 `probe-ui-1.3.0.js`：6 主题、ocean/dawn 计算变量与持久化、自定义 accent/bg 持久化、重置默认；收音机播放 `101 SMOOTH JAZZ`；翻译关后 `translationEnabled=false`、字幕 chip 含“原文”、识别行 `translation=""`（真实语音“昨天把它修好了。”与“音乐”）、悬浮 payload 去重；恢复翻译 `translationEnabled=true`；`consoleErrors=[]`。截图见 `release-1.3.0/verify/ui-portable/`。
- Linux AppImage 远端 headless：`version=1.3.0`、Radio 500、6 预设、dawn `#f3ede2`/`#b0663c`、state 落盘 `contentMode=radio`/`appearance.preset=dawn`/`translateEnabled=true`。
- macOS x64/arm64 zip：`unzip -tq` 通过、架构 x86_64/arm64、Info.plist 1.3.0、两包 `app.asar` 包含 updater/双开关/主题/Radio 核心与版本 1.3.0（未在真实 macOS 设备 GUI 启动）。

### 产物与遗留

- 四平台 1.3.0 产物保存在 `release-1.3.0/`（Windows 427,072,396 bytes / Linux 375,404,999 / macOS x64 363,292,078 / macOS arm64 359,141,242）；旧 `release-1.2.0`–`release-1.2.12` 与旧 Release 不动。
- 遗留：无签名/公证、无差分下载、GitHub API 限流回退 Atom、macOS 自动替换未实机验证、Linux/macOS 字幕未启用；收音机台标依赖第三方 favicon（回退 FM）；暂未做 EPG/睡眠定时/自定义 M3U 导入/本地全文检索（写入后续路线）。

## 1.2.12 详细记录（2026-12-20）

### 目标与问题

- 用户反馈“hy-mt3-1.8b 模型用这个，目前默认配置还是旧的”。
- 排查：
  - 源码 `subtitle.js` 的 `DEFAULT_SUBTITLE_CONFIG.model` 已是 `hy-mt3-1.8b`、`baseUrl` 已是 `http://192.168.0.3:1234/v1`，1.2.10/1.2.11 打包内 `app.asar` 默认值也相同。
  - 根因是升级用户复用了旧 `state.json`：1.2.10 只迁移旧 loopback 地址，没有迁移已保存的历史默认模型（1.2.9 默认 `hy-mt2-1.8b`；1.2.0–1.2.8 默认 `qwen3-4b-instruct-2507`），`sanitizeSubtitleConfig` 对已保存模型名原样保留，因此旧配置用户仍看到/使用旧模型。

### 调研与选型

- 对比三种方案：不迁移（保留现状，无法解决用户困惑）；每次启动强制替换旧模型（会覆盖用户主动选回的 `hy-mt2-1.8b`）；**版本化一次性迁移**（采用）：`defaultsVersion` 标记已迁移版本，仅在旧配置缺少版本或 `<2` 时把已知历史默认模型映射到 `hy-mt3-1.8b`，之后用户手动选择保留。
- 只迁移明确历史默认集合（`hy-mt2-1.8b`、`qwen3-4b-instruct-2507`，trim+小写比较），自定义模型名保留，避免误改用户配置；迁移逻辑纯函数放 `subtitle.js` 便于单测，`main.js` 的 `loadState()` 在 sanitize 前调用。
- 迁移后缓存 key 因含模型名自动隔离，旧缓存不删，按 30 天 TTL / 50MB LRU 自然淘汰；后续默认模型再变化时提升 `SUBTITLE_CONFIG_VERSION` 并追加迁移规则。
- 四平台同步发布：1.2.11 更新器在最新 Release 中按平台匹配资产名，只发 Windows 会导致 Linux/macOS 用户无法一键升级，因此 1.2.12 同步产出四平台包。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `subtitle.js` | 新增 `SUBTITLE_CONFIG_VERSION = 2`、`LEGACY_DEFAULT_MODELS`、`migrateLegacySubtitleDefaults(input)`；`DEFAULT_SUBTITLE_CONFIG` 增加 `defaultsVersion: 2`；`sanitizeSubtitleConfig` 输出保留 `defaultsVersion`；导出新函数/常量 |
| `main.js` | 导入 `migrateLegacySubtitleDefaults`；`loadState()` 读取旧 `state.settings.subtitles` 后先迁移再 `sanitizeSubtitleConfig` |
| `tests/translation-scheduling.test.js` | 新增 1 条迁移单测（默认配置/版本、旧默认模型大小写空白迁移、旧 loopback 地址迁移、自定义模型保留、`defaultsVersion:2` 后手动选 `hy-mt2-1.8b` 保留、sanitize 显式 base 保留） |
| `package.json`、`package-lock.json`、`.gitignore` | 版本 1.2.12；三平台 `artifactName` 更新为 `TV-Atlas-1.2.12-*`；忽略 `release-1.2.12/` |
| `HANDOFF.md`、`README.md`、`docs/wiki/**` | 同步 1.2.12 方案、架构、选型、演进、测试发布、迭代记录与 Release 文档 |

### 验证摘要

- `node --test` → **74/74 PASS**（本地 Windows Node 22）。
- Windows 便携包旧配置迁移探针（`release-1.2.12/verify/win-1.2.12-legacy-migration-probe.png(.log)`）：`version="1.2.12"`，旧 `127.0.0.1` + `hy-mt2-1.8b` 迁移为 `192.168.0.3` + `hy-mt3-1.8b` + `defaultsVersion:2`；设置弹窗输入框显示一致；手动保存 `hy-mt2-1.8b` 后返回/落盘 `model=hy-mt2-1.8b, defaultsVersion=2`，证明不会重复覆盖。
- Windows 便携包干净 profile 探针（`release-1.2.12/verify/win-1.2.12-clean-probe.png(.log)`）：默认 `hy-mt3-1.8b` / `http://192.168.0.3:1234/v1` / `defaultsVersion:2`。
- Linux AppImage 远端 headless 旧配置迁移探针（`release-1.2.12/verify/linux-1.2.12-headless.png(.log)`）：exit=0；`version="1.2.12"`；`[exec]` 与 `STATE_AFTER` 均为 `192.168.0.3` / `hy-mt3-1.8b` / `defaultsVersion:2`；主窗口截图正常（Linux 不启用字幕设置）。
- macOS x64/arm64 zip：`unzip -tq` 无错误；主程序架构 x86_64 / arm64；Info.plist 版本 1.2.12；Resources 模型目录齐全；`app.asar` 均含 `updater.js`、`renderer/app.js`、版本 1.2.12 以及 `SUBTITLE_CONFIG_VERSION = 2` / 迁移函数 / 默认 `hy-mt3-1.8b`，`main.js` 调用迁移函数。未在真实 macOS 上 GUI 启动/替换升级。

### 产物与发布

- 本地产物（`release-1.2.12/`，均保留）：
  - `TV-Atlas-1.2.12-win-x64.exe`：427,060,146 bytes，SHA-256 `EC8D962D6E9817847BDEE6F7953D42DA40A9E55FF78197EB513EE319E5D7A9F1`
  - `TV-Atlas-1.2.12-linux-x64.AppImage`：375,392,686 bytes，SHA-256 `D5854231D7AC23212FCBB5C842086CB50C9BAB0CE881B54A2F77E995F653A0FA`
  - `TV-Atlas-1.2.12-mac-x64.zip`：363,280,508 bytes，SHA-256 `2782D638677363F0875F16475E344F702FD4CCC9D3B458C20ED3678634393FC5`
  - `TV-Atlas-1.2.12-mac-arm64.zip`：359,129,672 bytes，SHA-256 `FE199F25377F0FC868C467FF5FA64B7186CD4DF977B9EF49F8CB07A3CFF631BB`
- 发布状态：已提交推送 `main`（提交 `e092f204f05fd6fa6de54dba28e20b0a0dc766c6`）并发布 GitHub Release `v1.2.12`：release id `489849852`，tag `v1.2.12` 指向该提交；四平台资产均 `state=uploaded` 且 GitHub API digest 与本地 SHA-256 一致：Windows exe asset id `909801792`（427,060,146 bytes，digest `ec8d962d...d7a9f1`）、Linux AppImage `909809497`（375,392,686 bytes，digest `d5854231...53a0fa`）、macOS x64 zip `909816672`（363,280,508 bytes，digest `2782d638...393fc5`）、macOS arm64 zip `909824124`（359,129,672 bytes，digest `fe199f25...c631bb`）；临时部署 key 已删除并确认 `DEPLOY_KEYS_REMAIN=0`；旧产物与旧 Release 全部保留；发布元数据已回填文档并推送 `main`。
- 遗留/未纳入：沿用 1.2.11 限制（无代码签名/公证、无差分下载、未在真实 macOS 上验证自动替换、Linux/macOS 实时字幕未启用）；本轮不改翻译提示词、缓存 key 版本、断句和界面逻辑。

## 1.2.11 详细记录（2026-12-20）

### 目标与问题

- 用户要求：“增加多系统版本打包，github一键升级功能”。历史状态：1.2.0 之后最新多平台包停留在 1.2.0，1.2.1–1.2.10 只构建了 Windows 便携包；应用内没有检查更新/下载/安装能力。

### 调研与选型

- 升级器方案对比：`electron-updater` 更适配 NSIS/DMG/AppImage 等安装器且依赖签名/发布元数据，对 Windows portable 与未签名 macOS zip 支持不完整；采用自研纯 Node `updater.js` + 状态机 + 平台 helper，统一支持 GitHub Release API（回退 Atom）、统一资产命名、SHA-256 校验与三平台替换策略。
- 资产命名：`TV-Atlas-1.2.11-win-x64.exe`、`TV-Atlas-1.2.11-linux-x64.AppImage`、`TV-Atlas-1.2.11-mac-x64.zip`、`TV-Atlas-1.2.11-mac-arm64.zip`；与 electron-builder 的 `artifactName` 一一对应，供 `platformAssetTarget`/`selectAsset` 精确匹配。
- 安全与边界：仅允许 `https://github.com/fuermos/tv-atlas-extended/releases/download/` URL；文件名禁止路径分隔与 `..`；下载写 `.part`，校验大小与 API digest 后原子重命名；失败清理临时文件；已存在且哈希匹配文件复用；安装失败/校验失败进入 error 状态，不删除用户数据/升级日志。
- 平台替换：
  - Windows portable：下载新版 exe；detached PowerShell helper 等待旧 PID 退出后 `Start-Process` 新版并写 `upgrade.log`。
  - Linux AppImage：`process.env.APPIMAGE` 定位当前文件；bash helper 等旧进程退出后备份 `.bak-<version>-<timestamp>`、复制到 `.new-$$` 并原子替换（失败恢复备份）、`nohup` 启动；无 `APPIMAGE` 时直接启动下载包。
  - macOS zip：从 `app.getPath('exe')` 向上定位 `.app`；父目录不可写/`/Volumes`/AppTranslocation 时回退 manual + `showItemInFolder`；否则 `ditto -x -k` 解压、找 `.app`、旧包改名备份、替换并 `open -n`，失败回滚。
- 多平台构建：实际产出由本机 Windows + 远端 `192.168.0.50` Docker `node:20-slim` 交叉构建（沿用镜像加速与跳过 onnxruntime CUDA 下载）；另新增 GitHub Actions workflow（`workflow_dispatch`，Node 22，三平台矩阵，可选 `release_tag` 上传已有 Release），避免在 tag 自动触发时与人工 Release 上传冲突。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `updater.js`（新增） | GitHub Release 检查（API 优先、Atom 回退）、semver 比较、`platformAssetTarget`/`expectedAssetName`、`selectAsset`、`validateAssetUrl`/`safeAssetFilename`、`downloadAsset`（流式进度、`.part`、size+SHA-256、复用）、digest 解析与文件 SHA-256 |
| `tests/updater.test.js`（新增） | 10 条单测（全 mock fetch）：semver、平台映射、资产选择、API/Atom、缺资产错误、URL/文件名白名单、下载进度/SHA-256/复用、digest 不匹配清理、不安全输入拒绝 |
| `main.js` / `preload.js` | 更新状态机与 IPC（get-state/check/install/open-release/show-downloaded）、`update-status`/`update-open` 事件；启动 4 秒静默检查；托盘与 macOS 应用菜单 `Check for Updates…`；三平台 helper 与 `updates/upgrade.log`；preload 暴露 update 方法与事件监听 |
| `renderer/index.html`、`renderer/styles.css`、`renderer/app.js`、`renderer/icons.js` | 顶部 `#updateBtn` 下载图标（发现更新红点/检查中动画）、更新弹窗（版本/平台、状态、进度条、Release notes、检查/下载并一键升级/打开下载目录/打开发布页/关闭）、Esc/遮罩关闭、web 模式隐藏、debug hook 增加 updateState/applyUpdateStatus/openUpdateModal/checkForUpdates |
| `package.json`、`package-lock.json`、`.gitignore` | 版本 1.2.11；三平台 artifactName 更新；`build.files` 增加 `updater.js`；新增 `test` 脚本 `node --test`；忽略 `release-1.2.11/` |
| `.github/workflows/build-release.yml`（新增） | `workflow_dispatch` 三平台矩阵构建（windows-x64 / linux-x64 / macos）：`npm ci`（跳过 CUDA）、`model:fetch`、`npm test`、electron-builder、upload-artifact；可选 `release_tag` 时 `gh release upload --clobber` |
| `HANDOFF.md`、`README.md`、`docs/wiki/**` | 同步 1.2.11 调研选型、架构、演进、测试发布、迭代记录与 Release 文档 |

### 验证摘要

- `node --test` → **73/73 PASS**（本地 Windows Node 22，含新增 updater 10 条）；`.github/workflows/build-release.yml` 通过 js-yaml 解析（jobs=`windows-x64,linux-x64,macos`）。
- 开发态 Electron 探针：更新弹窗可打开；真实 GitHub API 检查返回最新 `v1.2.10`、当前 `1.2.11` 高于最新 → up-to-date；修复 `.sub-field[hidden]` 未隐藏空框的 CSS 问题；模拟 `available` 状态渲染顺利（红点、Release notes、下载并一键升级按钮）。
- Windows 1.2.11 便携包干净 profile 探针（`release-1.2.11/verify/win-1.2.11-portable-probe.png(.log)`）：exit=0；`version=1.2.11`、`platform=Windows x64`、`resultPhase=up-to-date`、`modalVisible=true`、`source=api`、`error=""`。
- Linux 1.2.11 AppImage 远端解包 headless 探针（`release-1.2.11/verify/linux-1.2.11-headless.png(.log)`）：exit=0；`version=1.2.11`、`platform=Linux x64`、`resultPhase=up-to-date`、`modalVisible=true`、`source=api`。
- macOS zip 检查：两个 zip `unzip -tq` 无错误；主程序分别为 x86_64 / arm64；Info.plist 版本 1.2.11；app.asar 含 `updater.js` 与 `renderer/app.js`，package.json 版本 1.2.11；Resources 含 Smart Turn/Whisper/SenseVoice 模型目录。未在真实 macOS 设备上做 GUI 启动/替换升级验证。
- 远端 Docker Node 20 容器实测 `npm test` 为 64/73（缺 `node:sqlite` 的 9 条失败），故交叉构建只构建不跑测试；本地 Node 22 全量 73/73。

### 产物与遗留

- 本地产物（`release-1.2.11/`，均保留）：
  - `TV-Atlas-1.2.11-win-x64.exe`：427,059,819 bytes，SHA-256 `8F9BBD671F337434DD6FFC03FDCCE44792B97932EDCA49BD6B7A1B06ABCADF59`
  - `TV-Atlas-1.2.11-linux-x64.AppImage`：375,392,705 bytes，SHA-256 `8F7A77F6A451A69572541E6140B277F9980B0071BCB1BABF44FFAECA537CA178`
  - `TV-Atlas-1.2.11-mac-x64.zip`：363,280,231 bytes，SHA-256 `9187970DD7939BA623239E5C946B4892CC998047C4E4F800CB0DD2C9F71CC632`
  - `TV-Atlas-1.2.11-mac-arm64.zip`：359,129,395 bytes，SHA-256 `804DE9E36B353E5718D61FF0D092FB0DCC6F893DADCD94CD678C70352F753214`
- 发布状态：已提交推送并创建 GitHub Release `v1.2.11`：release id `489695101`，tag `v1.2.11` 指向 `66a484cb59124a7b5179933029bc770926dc46f0`；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows exe asset id `908975634`（427,059,819 bytes，digest `8f9bbd67...abcadf59`）、Linux AppImage `908981303`（375,392,705 bytes，digest `8f7a77f6...37ca178`）、macOS x64 zip `908989291`（363,280,231 bytes，digest `9187970d...1cc632`）、macOS arm64 zip `908994164`（359,129,395 bytes，digest `804de9e3...753214`）；临时部署 key 已删除并确认 `DEPLOY_KEYS_REMAIN=0`；旧产物与旧 Release 全部保留；发布元数据已回填文档并推送 `main`。
- 遗留/未纳入：无代码签名/公证（随包未签名）；无差分下载；Linux/macOS 实时字幕仍未启用；未在真实 macOS 上实机验证自动替换/升级 helper（仅结构与打包检查）；旧版 1.2.10 及更早无更新器，首次需手动下载 1.2.11。

## 1.2.10 详细记录（2026-12-20）

### 目标与问题

- 用户已在 LM Studio 加载 `hy-mt3-1.8b`，要求本轮接入并与上一轮 GitHub 调研改进一起做：“mt3 先用 lm studio 的，做到一起，使用方不一定有显卡能跑”；随后明确“模型地址要指向 192.168.0.3 不要用 127.0.0.1”。
- 上一轮已知可改进方向：翻译首 token/延迟仍有优化空间、字幕可观测性不足（看不到首字幕/首译文延迟）、缺少会话字幕导出、字幕仅在主窗口底部小窗展示且不够适合全屏/跨频道观看。目标：一次完成默认模型/地址更新、提示词与采样参数 A/B 选优、延迟/历史导出/独立悬浮窗增强，并保持旧配置兼容与数据安全。

### 调研与选型

- LM Studio `192.168.0.3:1234/v1` `/v1/models` 可用模型含 `hy-mt3-1.8b`、`hy-mt2-1.8b`、`qwen/qwen3-4b-2507` 与两个 embedding 模型；不内置 llama.cpp/权重（用户明确先用 LM Studio，且使用方可能无显卡），默认走局域网共享服务，设置仍可改任意 OpenAI 兼容地址/模型。
- Prompt/参数 A/B（`%TEMP%\tv-1210-bench\prompt-bench.js`，10 条多语测试句，`stream=true`，单轮）：
  - hy-mt3-1.8b：current（旧 system+context/temp0）107/227ms；official_t0 93/215ms；**official_params 51/198ms（采用）**；official_ctx_params 65/273ms；official_ctx_embed 122/417ms。
  - hy-mt2-1.8b：current 235/370ms；official_t0 184/423ms；official_params 86/387ms；official_ctx_params 220/406ms；official_ctx_embed 156/482ms。
  - 占位符测试各变体均保留 `⟦G1⟧`/`⟦G2⟧`；LM Studio 流式首 chunk 有约 25–40ms/400ms 调度抖动，样本为方向性结论。最终采用官方单轮指令（无 system、无上一句上下文）+ `temperature 0.7 / top_p 0.6 / top_k 20 / repetition_penalty 1.05`，按长度动态 `max_tokens`（128–512），`enable_thinking:false`；提示词版本 p1→p2 隔离旧缓存。
- 旧地址迁移取舍：只迁移旧默认 loopback（`127.0.0.1`/`localhost`/`[::1]` 且 `:1234/v1`），不覆盖用户自定义主机/端口与已保存模型名；文档按用户明确要求记录默认 `192.168.0.3:1234/v1`，不写任何个人 API Key。
- 字幕增强取舍：延迟指标放在渲染层（贴近真实观感、不改主进程协议）；字幕历史只保存在内存（最多 2000 条，停止后保留、新会话清空、导出时由主进程弹保存对话框）不自动落盘；悬浮窗用独立透明无边框 `BrowserWindow`（`alwaysOnTop`+`showInactive`+`skipTaskbar`、整卡拖拽、位置持久化、默认关闭），而不是在主画面叠 HTML 蒙层（可跨频道/全屏/不同视频比例保持置顶）。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `subtitle.js` | 默认 `baseUrl='http://192.168.0.3:1234/v1'`、`model='hy-mt3-1.8b'`；新增 `isLegacyLoopbackLmStudioUrl` 做旧 loopback 迁移；`TRANSLATION_PROMPT_VERSION=2`（缓存 key `p2`）；`buildTranslationBody` 改官方单轮指令 + 官方采样参数 + 动态 `max_tokens` + 占位符保留指令；新增 `overlayEnabled/overlayFontSize/overlayOpacity` 配置与校验 |
| `subtitle-export.js`（新增） | `formatSubtitleHistory(lines, format)` 输出 TXT、CSV（UTF-8 BOM，时间/语言/原文/译文）、SRT（`00:00:00,000`，重叠裁到下一句前 1ms）；过滤 discard/music/空行，限制字段与条数 |
| `main.js`、`preload.js` | 新增悬浮窗 `overlayWin`（透明无边框、置顶、不抢焦点、跳任务栏、关闭隐藏、位置尺寸持久化到 `state.settings.overlayBounds`、退出销毁）；IPC `subtitle:overlay-sync` / `subtitle:overlay-state` / `subtitle:export-history`（系统保存对话框写 UTF-8 文件）及 `overlay:update` 事件；preload 暴露 `subtitleExportHistory/subtitleOverlaySync/subtitleOverlayGetState/onOverlayUpdate` |
| `renderer/app.js` | 新增 `subtitleHistory`（最多 2000 条）、`subtitleSession` 延迟指标（首字幕/首译文/已记录句数）、`recordSubtitleHistory`、`scheduleOverlaySync`（约 30ms 节流最新 2 行）、`updateSubtitleLatencyUI`、`exportSubtitleHistory`；启动采集重置会话，discard 时移除历史；调试对象暴露 `exportSubtitleHistory`、`subtitleState` 增 `latency/historyCount/overlayPayload` |
| `renderer/index.html`、`renderer/styles.css` | 模型输入加 datalist（`hy-mt3-1.8b`/`hy-mt2-1.8b`）；新增悬浮窗开关、字号 14–40、透明度 30–100、会话延迟状态、导出格式（CSV/SRT/TXT）与导出按钮；hint 改局域网 LM Studio；Redis 占位符改 `redis://host:6379/0` |
| `renderer/overlay.html`、`renderer/overlay.js`（新增） | 独立悬浮字幕页：深色半透明卡片、最近 2 条双语字幕、可拖拽、支持字号/透明度/显示原文、`正在聆听…` 与音乐/错误样式、CSP 仅允许 self 脚本与内联样式 |
| `tests/translation-scheduling.test.js`、`tests/translation-cache-store.test.js`、`tests/subtitle-export.test.js`（新增） | 更新默认模型/地址、loopback 迁移、overlay 校验、p2 key、官方 prompt/采样/占位符断言；新增 4 条导出格式单测 |
| `package.json`、`package-lock.json`、`.gitignore` | 版本 1.2.10；三平台 artifactName 改 `TV-Atlas-1.2.10-*`；`build.files` 加入 `subtitle-export.js`；忽略 `release-1.2.10/` |
| `HANDOFF.md`、`README.md`、`docs/wiki/**` | 同步 1.2.10 调研、选型、改动、验证、产物与 Release 文档（旧版本 release 文档中的历史默认值/地址不改） |

### 验证摘要

- 单测：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js tests/translation-dictionary.test.js tests/smart-turn.test.js tests/subtitle-export.test.js` → **63/63 PASS**。
- 真实 LM Studio（`192.168.0.3:1234/v1`、`hy-mt3-1.8b`）默认配置 `testTranslation` ok 210ms（`大家好，欢迎来到直播。`）；便携探针内 ok 98ms（`大家好，欢迎收看直播。`）。
- 真实 SenseVoice + Hy-MT3 e2e（100ms 切片）：韩语 `ko_live.wav` 首译文 1284ms、final 4117/8262/8331ms、requests=6、SQLite 2 条、final 翻译 179ms；日语 `test_wavs_ja.wav` 首译文 1701ms、final 5194/7084ms、requests=5，投机复用成功。
- 持久化缓存 cold/warm（同 dataDir 新建第二引擎）：cold 6 请求/2 条落盘/0 命中/2 写入 → warm 4 请求/2 条/磁盘命中 2/累计命中 2/0 写入，`PASS_CHECKS` 全 true（p2 key 生效）。
- Windows 1.2.10 便携包干净 profile 探针（`release-1.2.10/verify/win-1.2.10-portable-probe.png(.log)`）：exit=0；`version=1.2.10`；默认模型/地址与弹窗输入框一致；双 ASR + Smart Turn ready；overlay 控件存在且重开默认关闭、字号 24px/透明度 85%、导出选项 `["csv","srt","txt"]`、空记录点击导出提示正确；overlayCheck 启用 created=true visible=false → sync 两行 visible=true → 关闭 enabled=false visible=false；悬浮窗离线渲染预览 `win-1.2.10-overlay-preview.png` 已目视确认。
- 曾短暂尝试整屏截图验证悬浮窗，发现抓到用户桌面其他窗口后立即删除临时截图（未入库/未交付），改为离线渲染 + 状态断言验证。

### 产物与遗留

- Windows x64：`release-1.2.10/TV-Atlas-1.2.10-win-x64.exe`，**427,047,082 bytes**，SHA-256 `73B3EE34EA236412C3F1BF74654D960056CFDFE542B42EEB64D048D39DF38DC6`；`release-1.2.10/verify/` 保存探针与悬浮窗预览证据。
- 1.2.0–1.2.9 旧产物与 GitHub Release 全部保留；未构建 Linux/macOS 1.2.10。
- 未纳入/后续可评估：FireRedVAD/神经 VAD、音源隔离、内置 llama.cpp/权重（本轮用户明确先用 LM Studio）、上一句上下文（A/B 更慢）、悬浮窗多屏/全屏兼容性实测、导出样式定制。
- 发布状态：已提交推送 `main`（提交 `66b760ced5172c1e31c57bf58afe64169b35debd`）并发布 GitHub Release `v1.2.10`：release id **`489636369`**，tag `v1.2.10` 指向该提交，Windows 资产 `TV-Atlas-1.2.10-win-x64.exe` asset id **`908674166`**（`state=uploaded`，427,047,082 bytes，API digest `sha256:73b3ee34ea236412c3f1bf74654d960056cfdfe542b42eeb64d048d39df38dc6` 与本地一致，下载 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.10/TV-Atlas-1.2.10-win-x64.exe>）；临时部署 key 已删除并确认 `DEPLOY_KEYS_REMAIN=0`；旧 Release 与 `release-1.2.0`–`release-1.2.9` 目录均保留。

## 1.2.9 详细记录（2026-12-19）

### 目标与问题

- 用户反馈“翻译模型怎么改成千问了，用这个 hy-mt2-1.8b”。排查发现 `DEFAULT_SUBTITLE_CONFIG.model` 自 1.1.3 起一直为 `qwen3-4b-instruct-2507`；1.2.2–1.2.8 的调度优化、短语包与 e2e 测试实际一直使用 `hy-mt2-1.8b`，但默认配置未同步，导致新版本/干净 profile 首次打开显示千问。本机 `%APPDATA%\TV Atlas\state.json` 无 `subtitles` 字段，读取时采用默认配置。
- 目标：把默认翻译模型改为 `hy-mt2-1.8b`；保留用户已保存的自定义模型（不静默覆盖旧 `state.json` 中的 `qwen3-4b-instruct-2507`）；按惯例升版 1.2.9、构建 Windows 便携包、更新文档并发布新 GitHub Release（保留旧版本与旧 Release）。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `subtitle.js` | `DEFAULT_SUBTITLE_CONFIG.model` 改为 `'hy-mt2-1.8b'`；`sanitizeSubtitleConfig` 对缺省/空白模型名回退新默认，保留自定义模型名 |
| `package.json` | `version` 1.2.9；`portable.artifactName` / `appImage.artifactName` / `mac.artifactName` 全部更新为 `TV-Atlas-1.2.9-*` |
| `package-lock.json` | 顶层与 `packages[""]` 版本号更新为 1.2.9 |
| `.gitignore` | 新增 `release-1.2.9/` |
| `tests/translation-scheduling.test.js` | 新增“默认翻译模型为 hy-mt2-1.8b、缺省/空白回退、自定义模型保留、旧 state 缺 model 字段补默认”测试 |
| `README.md` | 版本号 1.2.9；新增默认模型变更说明；LM Studio 快速配置步骤改为加载/填写 `hy-mt2-1.8b`；构建产物名、当前源码版本/发布状态、1.2.9 验证摘要更新 |
| `docs/wiki/01-architecture.md` | 默认配置示例与 `model` 说明改为 `hy-mt2-1.8b`（注明 1.2.0–1.2.8 默认值为 qwen3-4b，历史 Release 文档不改） |
| `docs/wiki/02-technology-options.md` | 新增 6.5 节：默认模型切换背景、方案取舍表（保持 Qwen / 默认 hy-mt2-1.8b / 强制迁移）、兼容说明 |
| `docs/wiki/03-evolution.md` | 新增阶段十三（1.2.9）；历史发布脚注补充 `v1.2.9` |
| `docs/wiki/04-testing-and-release.md` | 新增 1.2.9 测试结果；打包版本/产物大小 hash/旧目录保留说明更新；发布记录追加 `v1.2.9` |
| `docs/wiki/README.md` | 当前版本与验证摘要更新，索引表新增 `releases/v1.2.9.md` |
| `docs/wiki/releases/v1.2.9.md` | 新建 1.2.9 Release 文档 |
| `HANDOFF.md` | 最后更新与“本轮迭代：1.2.9”段落更新 |

### 验证记录

- 单测：58/58 PASS（新增默认模型测试）。
- 默认配置真实 LM Studio 冒烟：`{ok:true, model:"hy-mt2-1.8b", ms:430, translation:"大家好，欢迎观看直播。"}`。
- Windows 1.2.9 便携包构建：`npx electron-builder --win portable --x64 --config.directories.output=release-1.2.9`，产物 427,040,296 bytes，SHA-256 `482539B3E0D96167421D9C2F596B743032E8D722CA14B4043249114B0B3CE988`。
- 1.2.9 便携包干净 profile 探针：`version=1.2.9`、`cfg.model="hy-mt2-1.8b"`、`state.config.model="hy-mt2-1.8b"`、`#subtitleModel="hy-mt2-1.8b"`、`modelDefaultOk=true`、`subtitleTest` 返回 `{ok:true, model:"hy-mt2-1.8b", ms:499, translation:"大家好，欢迎观看直播。"}`、`previewMode=early`、`dictionaryEnabled=true`、`engine=auto`、双 ASR + Smart Turn ready；截图见 `release-1.2.9/verify/win-1.2.9-portable-probe.png`。

### 产物与发布

- 产物：`release-1.2.9/TV-Atlas-1.2.9-win-x64.exe`（427,040,296 bytes，SHA-256 `482539B3E0D96167421D9C2F596B743032E8D722CA14B4043249114B0B3CE988`），本地保留；1.2.0–1.2.8 产物与旧 Release 全部保留不覆盖。
- 发布：GitHub Release `v1.2.9` 已发布（release id `489139880`，tag `v1.2.9` 指向提交 `316105a`，Windows 资产 `TV-Atlas-1.2.9-win-x64.exe` asset id `906233872`，`state=uploaded`，427,040,296 bytes，API digest `sha256:482539b3...3ce988` 与本地 SHA-256 一致，下载 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.9/TV-Atlas-1.2.9-win-x64.exe>）；发布后文档提交回填 release/asset id 并推送 `main`。
- 说明：用户已有 `state.json` 若已保存过 `qwen3-4b-instruct-2507`，升级不会自动覆盖；可在字幕设置中手动改为 `hy-mt2-1.8b` 保存，或用干净 profile/新用户目录。未构建 Linux/macOS 1.2.9，多平台发布版仍为 1.2.0。

## 1.2.8 详细记录（2026-12-19）

### 目标与问题

- 用户反馈“翻译缓存感觉没用上，放了一段时间也没看到数据”，并要求优化音频断句规则、判断完整句子；确认 1.2.8 方案：缓存可见性/治理 + 断句完整度 + Smart Turn v3.2 语义端点，只做 Windows，保留 1.2.0–1.2.7 旧产物。
- 排查：
  1. `getCacheStats` 未 await async `stats()`，UI 统计恒为 0，缓存并非完全没写入。
  2. 草稿 partial 与归一化长度 <4 的短碎片（如 `去죠。`）也落 SQLite，制造大量低复用条目；旧库 439 条中多数是 ≤5 字碎片。
  3. 缓存 key v2 不含术语表内容、归一化无 NFKC；同 key 的 partial/speculative/final 可能并发重复请求模型。
  4. 断句固定 280ms 静音 + 3.4s 硬上限：自动句号会误触发提前收句、长韩语句在 3.4s 截断；缺“话是否说完”的语义信号；pending 评估若无 timer 唤醒，在整段音频一次性推送/帧停止时永不收句。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `subtitle.js` | `getCacheStats` async await store stats + dictionary + smartTurn；缓存 key v3（NFKC + glossaryHash）；草稿 partial `memoryOnly`；`isPersistableCacheSource` ≥4 字；单飞 `createTranslationSingleflight` 并调整 speculative/abort partial 顺序；无术语表时 v2 读透迁移（`lookupTranslationCache`/`translationLegacyCacheKey`/`normalizeLegacyComparableSource`）；完整度评估/端点决策/最长最新假设/强完整句提前收句；`REALTIME_VAD` 新增 5.2s 软延展、600ms/900ms 端点；日/韩规则增强；pending timer 唤醒与清理；Smart Turn detector 路径/状态/关停 |
| `smart-turn.js` | 新建：8s 音频窗口准备（末尾最多 128000 samples Float32，前端补零）、懒加载 `onnxruntime-node` 推理、prob clamp、并发互斥、超时/失败静默回退、close 释放 |
| `translation-cache-store.js` | SQLite `stats()` 新增 `cumulativeHits`/`hitRows`；`get`/`set` 支持 `memoryOnly`（仅读写内存 LRU，不触 Redis/SQLite） |
| `translation-dictionary.js` | 新增 `getGlossaryHash()`（SHA-256 前 12 位，空 none）；移除未使用 `dictionaryReady` |
| `renderer/app.js` | 缓存状态新增“磁盘累计命中 X 次 / Y 条”“语义断句 Smart Turn 已就绪/文本规则”；字幕设置弹窗打开时每 2 秒静默刷新并关闭停止；移除未使用参数 |
| `tools/fetch-smart-turn-model.js`、`package.json`、`package-lock.json` | 新增模型下载脚本（HF_ENDPOINT/hf-mirror/hf + SHA-256 校验）；版本 1.2.8；artifactName 更新；`model:fetch` 纳入 Smart Turn、新增 `model:fetch:smart-turn`；`build.files` 加 `smart-turn.js`；`extraResources` 加 `smart-turn/models`；依赖 `onnxruntime-node@1.20.1`；排除其 darwin/linux 二进制 |
| `licenses/Smart-Turn-BSD-2-Clause.txt`、`THIRD_PARTY_NOTICES.md`、`.gitignore` | 新增 BSD-2 许可全文并记录来源/上游；忽略 `smart-turn/models/` 与 `release-1.2.8/` |
| `tests/*`、`HANDOFF.md`、`README.md`、`docs/wiki/**` | 新增/更新缓存治理、完整度端点、单飞、Smart Turn 等单测（共 57 条）；同步架构/选型/演进/测试发布/迭代记录/索引与 Release 文档 |

### 关键取舍

1. **v3 key 必须带术语表哈希，同时保留 v2 读透**：直接切 v3 会让用户现有 SQLite/Redis 行全部失效；无术语表时 v2 译文仍有效，命中后异步写 v3；配置术语表时不复用旧行，避免旧译文绕过术语保护。不删除用户旧行，按 TTL/LRU 自然淘汰。
2. **草稿/碎片不落持久化**：草稿是不稳定前缀，3 字碎片几乎不跨句复用；只留内存 LRU 既保留瞬时复用，又让 SQLite 只存完整句，统计和命中率更真实。归一化长度阈值取 4，与草稿门控（CJK ≥4）一致。
3. **同 key 单飞而非更多并发**：hy-mt2 单机服务并发收益有限，重复请求只会增加延迟与 CPU 竞争；合并同 key 后每个调用方仍收到流式增量。
4. **断句采用文本规则 + Smart Turn 混合**：强完整句走文本快通道立即收句（不增加延迟）；只有 280ms 停顿后的不确定/未完成状态才调用 Smart Turn（220ms 预算），避免每句都付模型开销；模型不可用回退规则。3.4s 只在续接型 incomplete 时延到 5.2s，避免 1.2.5 曾否决的“更早切句导致长句截断”。
5. **不把端点判断交给翻译小模型**：hy-mt2 翻译延迟低但判断话轮结束不可靠；Smart Turn v3.2 int8 11.1MB 专用、多语言覆盖（含中/日/韩）、BSD-2 可再分发，成本/收益更合适。
6. **加载顺序硬约束**：`sherpa-onnx-node` 与 `onnxruntime-node` 同进程先加载前者会让后者 `onnxruntime_binding.node` 报 `The operating system cannot run %1`；应用主进程只加载 onnxruntime（sherpa 在子进程），测试脚本需先 onnxruntime 后 sherpa。

### 验证摘要

- 单测 **57/57 PASS**（命令见 [04-testing-and-release.md](04-testing-and-release.md) 1.2.8 节）。
- 真实 SenseVoice + `hy-mt2-1.8b` e2e：日 `pack_ja` final 1976/4553/6927ms 全 exact（`silence_complete`/`early_punct`/`silence_complete`）；英 `pack_en` 1602/4002/6186/8678ms 全 exact、requests=0、全 `silence_complete`；韩 `ko_live` 4105/7915/8090ms、requests=6、SQLite 2 条、长句 3424ms `maxlen`、短尾 `silence_turn` turn=0.99。
- 双会话持久化 e2e：cold 6 请求/2 条落盘/0 命中 → warm 4 请求/2 条磁盘命中/累计命中 2 次/命中条目 2/0 写入；草稿与 3 字短尾均未落盘。
- 旧 v2 缓存迁移 e2e：预置 2 条 v2 行最终命中旧译文并写 v3，`entries=4`、`cumulativeHits=2`、`writes=2`，2 条 `translate cache migrated v2->v3`。
- Smart Turn 真实 wav 概率探针句末概率显著升高（0.956–0.991）；音乐/语音集成 7/7 PASS。
- 便携 exe 干净 profile 探针 exit=0：`version=1.2.8`、双引擎 + Smart Turn ready、缓存状态含“磁盘累计命中 / 语义断句 Smart Turn 已就绪”；证据 `release-1.2.8/verify/win-1.2.8-portable-probe.png(.log)`。

### 产物与遗留

- Windows x64：`release-1.2.8/TV-Atlas-1.2.8-win-x64.exe`，427,040,301 bytes，SHA-256 `7A8B6E5C65EFA942259AF557B878DACFABF8306F16DA8D27F7AD801181818E70`；`release-1.2.8/verify/win-1.2.8-portable-probe.{png,png.log}`；旧 1.2.0–1.2.7 目录与 Release 全部保留。
- 发布：GitHub Release `v1.2.8`（release id `488762872`，tag 指向 `262f849`，资产 `TV-Atlas-1.2.8-win-x64.exe` asset id `904337900`，`state=uploaded`，427,040,301 bytes，API digest 与本地 SHA-256 一致；下载 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.8/TV-Atlas-1.2.8-win-x64.exe>）。
- 遗留：未构建 Linux/macOS 1.2.8；语义断句阈值与续接窗口为经验值，后续可按语言细化；旧 v2 行有术语表时不命中；Smart Turn 缺失时回退文本规则（功能仍可用但语义端点失效）。

## 1.2.7 详细记录（2026-12-18）

### 目标

- 用户说“好的继续扩充”：把 1.2.6 的内置短语包从 155 条扩充到约 800+ 条，保持“短语包 → KV 缓存 → LLM”链路不变，交付新的 Windows 便携包并发布 GitHub Release `v1.2.7`，旧版本产物一律保留。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `dictionary/phrases.jsonl` | 155 → **825 条**（新增 670：ja +266 / ko +193 / en +211；最终 ja 327 / ko 244 / en 254）；覆盖寒暄/客套/致谢/道歉/指令回应/日常问答/新闻播报套话/天气灾害/YouTube 订阅点赞与结束语/广告前后衔接/体育娱乐反应；全部自写整理，不含版权字幕语料；文件头写明 1.2.7 数量分布 |
| `translation-dictionary.js` | `FUZZY_MAX_CANDIDATES` 240 → **600**，候选池扩大后避免长句近似命中被截断；查找层级、≤24 字符限制与 ≥0.94 阈值不变 |
| `tools/build-dictionary-pack.js` | 输出头注释改为通用 `# TV Atlas 内置短语包`，不再写死版本号 |
| `tests/translation-dictionary.test.js` | 新增 1 条“扩充包抽样”测试：6 条新增 ja/ko/en 条目精确命中 + 长句 1 字差异 `最後までご覧いただきありがとございました` 经 `layer=fuzzy` score≈0.952 命中“感谢您看到最后” |
| `package.json`、`package-lock.json`、`.gitignore` | 版本升 1.2.7、三平台 artifactName 更新为 `TV-Atlas-1.2.7-*`；`.gitignore` 加 `release-1.2.7/` |
| `HANDOFF.md`、`README.md`、`docs/wiki/**` | 同步架构/选型/演进/测试发布/迭代记录与索引，新增 `docs/wiki/releases/v1.2.7.md` |

### 关键取舍

1. **仍不下调近似阈值 0.94**：扩充后同长度候选变多，下调会增加误命中；保持 0.94 + 重复音折叠，长句仍只允许 1 字差异内的小范围近似。
2. **候选上限 240 → 600**：825 条里长度接近的候选子集变大，600 足以覆盖；无语言提示的全表近似未命中实测 500 次约 1ms，性能可忽略。
3. **不引入受版权约束语料**：新增条目全部自写整理；CC-CEDICT/JMdict、GPL 记忆库代码集成等维持 1.2.6 的否决结论。
4. **草稿预览仍可能调用模型**：`early` 草稿源是无标点 ASR 的不稳定前缀（常与包内条目不同），最终句由短语包命中本地返回；e2e 中日/韩的少量请求均来自草稿预览，最终句未调用模型。

### 验证摘要

- 单测 **47/47 PASS**；短语包校验 `entries=825 duplicates=0 invalid=0`（ja 327 / ko 244 / en 254）；运行时 `phrases=825, fuzzy=824, glossary=0, invalid=0`。
- 真实 SenseVoice + `hy-mt2-1.8b` e2e（新音频全部取自 1.2.7 新增条目，摘要 `release-1.2.7/verify/e2e-127-summary.txt`）：
  - 日文 3 句：最终句全部 `dictionary hit layer=exact`（大家好 / 那么开始吧 / 今天就到这里），最终 2003 / 4618 / 6952ms；`requests=3` 均为草稿预览。
  - 韩文 3 句：最终句全部 `dictionary hit layer=exact`（辛苦了 / 今天就到这里 / 下期见），最终 1696 / 4492 / 6967ms；`requests=2` 均为草稿预览。
  - 英文 4 句：最终句全部精确命中，`requests=0`，最终 1599 / 3984 / 6153 / 8644ms。
- 便携 exe 干净 profile 探针 exit=0：`version=1.2.7`、双引擎 ready、`previewMode=early`、`cacheBackend=sqlite`、`dictionaryEnabled=true`、`phrases=825, glossary=0, fuzzyCandidates=824, lastError=""`、复选框默认勾选、设置页显示“短语包 825 条”；截图/日志 `release-1.2.7/verify/win-1.2.7-portable-probe.png(.log)`。

### 产物与发布

- `release-1.2.7/TV-Atlas-1.2.7-win-x64.exe`：418,796,562 bytes，SHA-256 `149F6B70F05C8DA0FDA9623A44E20706780B2B9D87E4A6F2AA5F1BF6C7FD72F7`；1.2.0–1.2.6 目录与产物全部保留。
- 发布：GitHub Release `v1.2.7`（release id `487998884`，tag 指向 `54c5981`），资产 `TV-Atlas-1.2.7-win-x64.exe`（asset id `901423886`，`state=uploaded`，418,796,562 bytes）。
- 遗留：内置包仍以高频套话为主，新闻正文长句走 LLM；术语表默认无内置文件；ASR 识别形态波动仍可能漏命中；草稿预览阶段可能调用模型；未构建 Linux/macOS 1.2.7。
## 1.2.6 详细记录（2026-12-18）

### 问题与排查

- 1.2.5 之后用户提出：“能不能通过现有开源的一些翻译字典技术提高翻译效率”，并希望把累计的翻译数据/常用语打包进应用。
- 现状：每句都是“等 ASR → 查 KV 缓存 → 等模型”，寒暄、开场白、结束语等高频短句每次都要走一次 LLM，虽有缓存但首次播放、切台、清缓存后仍要等。
- 目标顺序：**精确短语包 → 短句规范化/近似 → 现有 KV 缓存 → LLM**，并保留开关与可量化统计。

### 技术调研与许可结论

| 候选 | 许可 | 结论 |
| --- | --- | --- |
| 自建短语包（JSONL） | MIT（自写） | 采用，随 asar 打包 155 条 |
| 术语表 + 占位符保护 | — | 采用（`⟦G1⟧` 保护 + 还原） |
| OmegaT / Translate Toolkit（TM） | GPLv3 / GPL | 只借鉴“记忆 + 相似度”思路，不集成代码 |
| CC-CEDICT / JMdict | CC BY-SA 3.0 / 4.0 | 不采用（逐词直译不可用；打包需署名与同方式共享） |
| Apertium / Moses / Argos / LibreTranslate | GPL / LGPL / AGPL | 不采用（替换链路成本高、质量与流式性不如现有 LLM） |
| 语义向量缓存 | 视实现 | 不采用（误命中风险，用户已否决） |

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `translation-dictionary.js`（新增） | `normalizeDictionarySource`、`collapseRepeats`（仅假名/谚文）、`editDistance`/`similarity`、`parsePackJsonl`、`createTranslationDictionary`（`lookup/protect/stats/reload/resetStats`）；查找层级：`lang|norm` 精确 → 唯一源 → 多候选按 lang/any 收敛（歧义即 miss）→ 重复音折叠后精确 → ≤24 字符近似（长度差 ≤2、候选 ≤240、≥0.94）；常量 `MAX_PACK_ENTRIES=20000`、`MAX_SOURCE_CHARS=160`、`MAX_TRANSLATION_CHARS=240`；术语表按词条长度降序替换占位符并支持大小写/空格变体还原 |
| `dictionary/phrases.jsonl`（新增） | 155 条自写高频口语/播报套话（ja 61 / ko 51 / en 43），文件头声明 MIT 自整理、不含版权字幕语料 |
| `tools/build-dictionary-pack.js`（新增） | `--in <tsv|jsonl> --out <jsonl>` 构建（去重、校验、语言统计、写头注释）；`--check <jsonl>` 校验并以 exit 1 报异常 |
| `subtitle.js` | 引入字典模块；`DEFAULT_SUBTITLE_CONFIG.dictionaryEnabled=true` 与 sanitize；新增 `translateStreamPrepared`（术语保护 → 请求 → 还原，日志 `glossary protect terms=N chars=M`）替换 partial/speculative/final 三处调用；partial 在草稿门控后、缓存查询前查字典（命中 emit `provisional`，日志 `mode=draft|clause layer=exact|fuzzy`）；final 在中文直通后、KV 缓存前查字典（`translate final dictionary hit`）；`getCacheStats()` 合并 `dictionary.stats()`，新增 `getDictionaryStats()` |
| `renderer/index.html`、`renderer/app.js` | 字幕设置新增 `#subtitleDictionaryEnabled` 复选框（“内置短语包 / 术语表（命中即本地返回，不调用翻译模型）”，默认勾选）；配置初值/回填/保存；缓存状态文本追加“短语包 N 条 · 命中 X（精确 A / 近似 B）· 术语 N 条” |
| `tests/translation-dictionary.test.js`（新增）、`tests/translation-scheduling.test.js` | 12 条字典测试 + 1 条开关默认值测试 |
| `package.json`、`package-lock.json`、`.gitignore` | 版本升 1.2.6、三平台 artifactName 更新；`build.files` 加入 `translation-dictionary.js` 与 `dictionary/**/*`；`.gitignore` 加 `release-1.2.6/` |
| `HANDOFF.md`、`README.md`、`docs/wiki/**` | 同步架构/选型/演进/测试发布/迭代记录，新增 `docs/wiki/releases/v1.2.6.md` |

### 关键取舍

1. **为什么不下调近似阈值**：真实韩语 e2e 中 ASR 多识别一个“해”，15/16 = 0.9375，刚好低于 0.94；降到 0.93 会让 14 字句的 1 字差异（13/14 = 0.929）也命中，误配风险上升。改用“重复假名/谚文折叠后再精确”这条更窄的规则，既不放宽阈值也补住了 ASR 叠字。
2. **为什么长句永不做模糊**：长句只差一个字也可能语义相反（否定、数量、人名），且候选扫描成本高；模糊只保留给 ≤24 字符短句。
3. **为什么内置包与用户缓存分离**：短语包是只读资源（随包发布 + 用户目录扩展），清空翻译缓存不应丢内置内容；用户包同 key 覆盖内置，便于自行修正译文。
4. **为什么不用 CC-CEDICT / JMdict 逐词翻译**：日中、韩中直译词序与助词处理不可用；许可为 CC BY-SA，需要署名与同方式共享，收益不足以承担合规成本。

### 验证摘要

- 单测 46/46；短语包校验 `entries=155 duplicates=0 invalid=0`（ja 61 / ko 51 / en 43）。
- 真实 SenseVoice + `hy-mt2-1.8b`：日文样例 `requests=0`、三句全部本地命中、最终 1340/3767/6978ms；韩语样例首译文 1273ms、`requests=1`（被取代的前缀）、第三句经折叠命中。
- 便携 exe 与 unpacked 干净 profile 探针 exit=0：`version=1.2.6`、双引擎 ready、`phrases=155`、`glossary=0`、`lastError=""`、复选框默认勾选。

### 产物与遗留

- `release-1.2.6/TV-Atlas-1.2.6-win-x64.exe`：418,788,471 bytes，SHA-256 `0AC03649E23A2BCC4CFD369C7D06A6437EF26CEA397D2AA5464E2752DC2D77E9`；1.2.0–1.2.5 目录与产物全部保留。
- 发布：GitHub Release `v1.2.6`（release id `487915766`，tag 指向 `f1482be`），资产 `TV-Atlas-1.2.6-win-x64.exe`（asset id `901184585`，`state=uploaded`，418,788,471 bytes）。
- 遗留：内置包覆盖有限；术语表需用户自备文件；ASR 识别形态波动会漏命中；未构建 Linux/macOS 1.2.6。
## 1.2.5 详细记录（2026-12-18）

### 问题与排查

- 用户反馈 1.2.4 的韩语/日语字幕翻译仍有明显延迟，并提出累计翻译数据/打包常用短语的后续思路。
- 读取真实 `subtitle.log` 最近 2 分钟 23 个 utterance：12 个达到 3.4s 上限，`translate partial ok` 0 次；1.2.3/1.2.4 的“完整分句才预览”在无标点连续语音上完全不触发，虽然最终 ASR 平均约 148ms、翻译约 120ms，但首条译文仍要等约 3.5–4s。
- 修改前用新诊断测试桩 `%TEMP%\tv-translate-bench\e2e-125.js` 测 1.2.4 基线（真实 SenseVoice + 本地代理转发 LM Studio `hy-mt2-1.8b`，100ms 切片）：日文首条译文 4485ms、最终 4628/7205ms、请求 2 次；韩语首条 4000ms、最终 4105/7847/7898ms、请求 2 次；均无任何部分翻译。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `subtitle.js` | `REALTIME_VAD` 保持 `maxUtteranceMs=3400`、`silenceEndMs=280`、`partialIntervalMs=280`；`EARLY_FINALIZE_MIN_SILENCE_MS` 224→256；`DEFAULT_SUBTITLE_CONFIG` 新增 `previewMode:'early'`，`sanitizeSubtitleConfig` 校验 `early|clause`（缺省/非法回退 `early`）；新增导出 `previewTranslationSourceFor`（闭合分句优先 `draft:false`，early+CJK≥4 返回无标点前缀 `draft:true`）与 `isUsefulEarlyDraftSource`；`maybeStartPartialTranslation` 使用草稿源并限制每个 utterance 最多一个 early draft（`partialDraft`），日志 `mode=draft|clause`、事件 payload 增加 `provisional`，草稿译文写现有 KV 缓存；`finishUtterance` SenseVoice 分支在最终 decode 前 `startSpeculativeTranslation(utt)`（候选 `lastHypothesis || committedText`，需 `isUsefulPreviewSource`、非中文直通/非音乐，15000ms 超时，支持直接复用匹配的部分译文）；`finalizeUtteranceTextAsync` 缓存 miss 后比较规范化文本一致则等待/校验/复用 speculative（`canReuseSpeculativeTranslation`，写最终缓存与 `previousPair`，日志 `translate final speculative reused`），否则 `cleanupSpeculativeTranslation` abort 并走常规链路；`finishUtteranceResult`/`discardUtterance`/`finishMusicUtterance`/`abortAllTranslations` 清理 speculative；`createUtterance` 新增 `partialDraft`、`speculative`；日志新增 `translate speculative ok/failed` |
| `renderer/index.html`、`renderer/app.js` | 字幕设置“源语言”后新增“预览翻译”下拉 `#subtitlePreviewMode`（`early` 尽早预览 / `clause` 完整分句）；`subtitlePreviewMode` ref、配置初值 `previewMode:'early'`、`fillSubtitleModal` 回填、`saveSubtitleSettings` 提交 patch |
| `tests/translation-scheduling.test.js` | 新增 4 条测试：early/clause 预览门控与 `isUsefulEarlyDraftSource`（韩/日可用、英文不早草稿、闭合分句非 draft、日语末尾标点可 draft）、`canReuseSpeculativeTranslation` 匹配、`previewMode` 默认/sanitize/旧配置回退、`REALTIME_VAD` 参数；`shouldEarlyFinalizePartial` 门槛测试改为 256ms（224 false / 256 true） |
| `package.json`、`package-lock.json`、`.gitignore` | 版本升 1.2.5，三平台 `artifactName` 改 `TV-Atlas-1.2.5-*`；`.gitignore` 加 `release-1.2.5/` |
| `HANDOFF.md`、`README.md`、`docs/wiki/**` | 同步架构/选型/演进/测试发布/迭代记录/Releases 文档，新增 `docs/wiki/releases/v1.2.5.md` |

### 关键取舍

1. **为什么取消“稳定 ≥200ms”时间门槛**：LocalAgreement committed 在连续语音中约每 280–330ms 更新一次，会在达到门槛前重置计时导致草稿永不触发；改为“闭合分句优先 + CJK ≥4 单位 + 每个 utterance 最多一次草稿”，既尽早触发又避免长句期间 10 次重译闪烁。
2. **为什么只对 CJK 做早期草稿**：英文 A/B 中半句 `And presented him with.` 被模型补成“然后把他带了过来。”，误导明显；英文等拉丁语言保留 1.2.2/1.2.3 的完整分句/句末策略。
3. **为什么保留 3400ms 上限而不是 2800ms**：2800ms 实测把日文长句从中间截断，第二段丢失“50円の学校販売の”上下文，译文变成“如果不带的话，需要支付五十日元作为学校费用。”+“买我的面包。”且请求数飙升到 11；质量优先，拒绝以错误译文换时间。
4. **为什么提前收句静音门槛从 224 调到 256ms**：引入异步翻译负载后，224ms 边界竞争把日文“うちの中学は弁当制で。”提前切断，后续长句再被上限切坏；256ms 恢复基线分段与译文质量，同时保留短句提前收句能力。
5. **投机翻译的复用条件与清理**：只在最终文本与 `lastHypothesis || committedText` 规范化一致时复用，韩语/英文常出现最终文本多出词尾，取消投机请求走常规最终翻译，正确性优先；投机、部分、最终请求各自 controller 与 epoch/discard 校验，避免晚到回写。
6. **草稿与最终共用缓存 key**：草稿译文写入同一 KV（`v2|...`），重复片段可直接命中；因为最终结果会覆盖显示，草稿缓存命中对用户表现为更快预览，不会把草稿当最终提交（最终仍按最终文本查/写缓存）。事件带 `provisional` 字段供后续 UI 区分草稿样式。
7. **暂不做累计短语包**：用户提出可累计翻译数据并打包常用语言高频短语；本轮优先解决延迟感知与实测验证，短语包预热/术语表留待后续评估语料质量与体积。

### 验证摘要

- 单测：**33/33 PASS**（原 29 + 新增 4；含 256ms 提前收句门槛）。
- 音乐/语音集成回归：**7/7 PASS**。
- 真实 SenseVoice + 本机 LM Studio `hy-mt2-1.8b` e2e（`e2e-125.js`，100ms 切片）：
  - 日文 `test_wavs_ja.wav`（7.2s）：`firstTranslationAt=1690ms`（基线 4485ms，-2795ms/-62%），最终 `4383/7054ms`（基线 4628/7205ms），请求 4 次（2 draft + 2 speculative 全部 `translate final speculative reused`），最终译文 `我们中学实行便当制度，如果无法携带便当的话。` / `购买售价50日元的学校出售的面包。` 与基线一致。
  - 韩语 `ko_live.wav`（7.8s，Edge-TTS `ko-KR-SunHiNeural` +8%）：`firstTranslationAt=1374ms`（基线 4000ms，-2626ms/-66%），最终 `4071/7787/7834ms`（基线 4105/7847/7898ms），请求 6 次（2 draft + 2 speculative 未命中取消 + 2 最终），最终译文与基线相同 `大家好，今天我给大家带来一些新的消息。` / `这次的消息内容真的非常令人惊讶，让我们一起看看吧。` + 噪声行 `去交。`。
  - `previewMode=clause` 日文回归：请求 2 次、无 draft、最终 4399/7093ms；英文回归：无英文早草稿、最终译文正常（`部落首领召唤了那个男孩。` / `并给了他50枚金币。`），speculative 因文本不一致产生 2 次额外并行请求。
- 便携 exe 干净 profile 探针：exit=0；`version=1.2.5`；`available=true`、`ready=true`、双引擎 ready；默认 `previewMode=early`、`cacheBackend=sqlite`；`#subtitlePreviewMode` 存在、选项 `["early","clause"]`、默认选中 `early`；弹窗渲染正常；证据 `release-1.2.5/verify/win-1.2.5-portable-probe.{png,png.log}`。

### 产物与遗留

- Windows x64：`release-1.2.5/TV-Atlas-1.2.5-win-x64.exe`，418,780,247 bytes，SHA-256 `2A43EDDE8D67DFFCE6DE9E2220FDF8D364498EC2BF1DCA1F3C94E37C21547003`；1.2.4 及更早产物保留未动。
- 遗留：韩语/英文 speculative 复用率低于日语，文本不一致时会多 1–2 次并行请求；草稿/最终样式尚未在 UI 区分（payload 已有 `provisional`）；短语包/常用语预热未做；尚未创建 1.2.5 GitHub tag/Release，未构建 Linux/macOS 1.2.5。

## 1.2.4 详细记录（2026-12-18）

### 问题与调研

- 用户澄清：要的是“类似 Redis 的 KV 缓存”——持久化、重启应用后仍命中、跨采集会话复用，而不是 LLM 服务端 KV cache；并指定参考 `https://github.com/dlsandy/Transub-Player`，同时调研 GitHub 现有方案。
- `dlsandy/Transub-Player` 调研：仓库未声明许可证（GitHub license API 404），不可复制代码；全仓无 Redis/SQLite，缓存是按媒体路径 SHA1 前 12 位分目录的磁盘文件（后缀 `.cache.json`，内容实际为 `Start\tText\tZh` TSV）；打开媒体时按“开始时间|原文”读回内存，保存用临时文件 + `File.Move` 原子替换，写入前校验目标文字。局限：只在同一媒体内复用、不能跨视频/频道/直播共享，无 TTL/容量上限/LRU/并发与损坏恢复，key 不含模型/提示词版本。仅借鉴持久化/原子写/语种校验思路，不采用其方案。
- GitHub 相关工作：`ardadursun1/real-time-translator`（MIT，内存 + SQLite WAL 异步落盘 + RapidFuzz≥90% 模糊匹配、2500 条 LRU）；`DarlingGoose/LST`（MIT，IndexedDB 按 service+video+model+target 存、LRU、校验目标文字）；`rockbenben/subtitle-translator`（MIT，逐行 IndexedDB/CLI JSON 缓存、断点续译）；`yubinkim444/llm-cache-proxy`（MIT，本地 SQLite 缓存 OpenAI 响应、TTL、命中 header）；`zilliztech/GPTCache`（语义缓存过重且字幕误命中风险）；LiteLLM/Redis 缓存多为网关层共享。结论：直接做实时字幕 Redis 缓存的成熟项目很少；最贴合本桌面端的是内嵌本地持久化 KV + 可选 Redis，不做 HTTP 代理层、不做模糊/语义匹配。
- 运行时实测：Electron 45.8.0 内置 Node 24.24.0、SQLite 3.54.1，`node:sqlite` 可直接加载（`DatabaseSync/StatementSync/Session/constants/backup`），零原生依赖；系统 Node v22.23.2 也可用但打印 ExperimentalWarning。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `translation-cache-store.js`（新增） | 导出 `DEFAULT_MEMORY_LIMIT=512`、`DEFAULT_SQLITE_MAX_ENTRIES=50000`、`DEFAULT_TTL_MS=30天`、`DEFAULT_MAX_BYTES=50MB`、`REDIS_PREFIX='tvatlas:tr:v1:'`、`REDIS_TIMEOUT_MS=180`、`REDIS_RETRY_MS=30000`、`createTranslationCache`、`createSqliteStore`、`createRedisStore`、`createTranslationCacheManager`；SQLite 表 `translation_cache(key PK, source_norm, source_text, translation, model, base_url, target_lang, prompt_version, created_at, last_hit_at, hit_count)` + `last_hit_at` 索引；WAL / `synchronous=NORMAL` / `busy_timeout=3000`；每 64 次写入维护（TTL、按 `last_hit_at` 留最近、超 50MB 按最旧 10% 裁剪 + `wal_checkpoint(TRUNCATE)`）；打开前检测文件头，非 SQLite 头则连同 `-wal`/`-shm` 改名为 `.corrupt-<ts>` 再重建；`node:sqlite` 不可用回退内存；Redis 懒加载 ioredis，`lazyConnect`、`connectTimeout:800`、`maxRetriesPerRequest:0`、`retryStrategy:()=>null`、命令 180ms 超时，失败 30 秒内跳过；manager lookup memory→Redis→SQLite，Redis 模式写入 Redis + 本地 SQLite，`clear()` 清三层并 `VACUUM`+截断 WAL，`stats()` 返回后端/有效后端/条目/文件字节/Redis 状态/命中统计 |
| `subtitle.js` | 引入 `translation-cache-store.js`；新增 `TRANSLATION_TARGET_LANG='zh-Hans'`、`TRANSLATION_PROMPT_VERSION=1`；默认配置新增 `cacheBackend:'sqlite'`、`redisUrl:''` 并校验（仅 `redis:`/`rediss:`，不写日志）；`translationCacheKey` 升为 `v2|zh-Hans|p1|baseUrl(去尾斜杠)|model|normalizeComparableSource(text)`；新增 `translationCacheMeta`；删除本地内存 LRU 实现改用 manager；`maybeStartPartialTranslation` 改异步查缓存并带 `partialCacheSeq`/`finalRequested` 过期校验；`finalizeUtteranceText` 改同步 wrapper + `finalizeUtteranceTextAsync`，新增 `finalTranslationStarted` 防重；命中日志带 `layer=...`；`stop()` 关闭 store；引擎导出 `getCacheStats`/`clearTranslationCache`；`resetSession` 不清缓存 |
| `main.js`、`preload.js` | 新增 IPC `subtitle:cache-stats` / `subtitle:cache-clear`，preload 暴露 `subtitleCacheStats()` / `subtitleClearCache()` |
| `renderer/index.html`、`styles.css`、`app.js` | 字幕设置弹窗新增“翻译缓存”模式选择（`sqlite` / `memory` / `redis`）、Redis 地址输入、缓存状态文本、“清空翻译缓存”按钮；`fillSubtitleModal` 回填、`saveSubtitleSettings` 保存新字段、`formatSubtitleCacheStats` / `refreshSubtitleCacheState` / `clearSubtitleCache`；清空结果通过 `subTestResult` 展示 |
| `package.json`、`package-lock.json` | 新增依赖 `ioredis@^6.2.0`；版本 1.2.4；三平台 `artifactName` 改 `TV-Atlas-1.2.4-*`；`build.files` 加入 `translation-cache-store.js` |
| `tests/translation-cache-store.test.js`（新增） | 11 条单测：v2 key 维度、SQLite 持久化/重开/`source_norm` 防碰撞、manager 模拟重启、memory 不落盘、sqlite 不可用回退、TTL/LRU/maxBytes、损坏文件及 sidecar 恢复、clear、Redis fake 命中/清空、Redis 失败回退、ioredis 加载 |
| `.gitignore`、`HANDOFF.md`、`README.md`、`THIRD_PARTY_NOTICES.md`、`docs/wiki/**` | 忽略 `release-1.2.4/`；同步版本、缓存说明、调研选型、演进、测试发布、迭代记录、`releases/v1.2.4.md`；第三方组件表补 `ioredis`（MIT） |

### 关键取舍

1. **为什么默认 SQLite 而不是直接上 Redis**：用户桌面单机场景不应被迫部署外部服务；SQLite 满足“持久化、重启仍命中、跨采集会话复用”的“类 Redis KV”需求；Redis 作为可选共享后端，并写本地 SQLite 兜底，Redis 挂了不影响翻译。
2. **为什么选 `node:sqlite`**：Electron 45 内置，无需原生编译/rebuild，避免 `better-sqlite3` 等随 Electron ABI 和跨平台打包带来额外负担；虽标记 Experimental，但实测 Electron 45.8.0 读写/重开/损坏恢复均正常。
3. **缓存 key 升 v2 + `source_norm`**：相比 1.2.3 的 `v1|baseUrl|model|text`，加入 `targetLang` 与 `promptVersion`，防止换模型/改提示词/改目标语言后误用旧译文；SQLite 额外保存 `source_norm` 并在读取时二次校验，防止归一化碰撞或 key 冲突误命中。
4. **容量与数据安全边界**：默认 30 天 / 50,000 条 / 50MB；只缓存成功非空译文；不缓存失败/取消；损坏文件及 sidecar 不删除而是改名保留；`clear()` 才显式删除条目并 `VACUUM` + `wal_checkpoint(TRUNCATE)` 收缩文件；设置中提供“仅内存”模式供不想字幕落盘的用户选择。
5. **异步缓存不会造成旧结果回写**：部分翻译查缓存 await 期间若文本已更新/已收句/已 discard，通过 `partialCacheSeq`、`finalRequested`、`finalDone`、`discarded`、会话 epoch 校验丢弃；最终翻译用 `finalTranslationStarted` 防止并发重复发起。
6. **不做模糊/语义匹配**：实时字幕相近台词语义可能不同，模糊匹配容易误命中；保持归一化精确匹配（忽略大小写/空白/标点）并校验 `source_norm`。
7. **缓存命中与 LLM KV cache 的区分**：文档继续明确服务端 KV 由 LM Studio/llama.cpp 管理；应用层结果缓存（内存+SQLite/Redis）覆盖完全相同的分句/整句二次出现，两者互补；`promptVersion` 使提示词变更时缓存整体隔离。
8. **隐私提示**：`translation-cache.sqlite` 会保存识别原文与译文；UI 缓存状态展示磁盘条目数与体积，允许一键清空或切仅内存；日志不输出 Redis URL 与 API Key。

### 验证摘要

- 单测：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js` → **29/29 PASS**（原 18 条 + 新增 11 条）。
- Electron 45.8.0（Node 24.24.0）运行时：SQLite 写入→关闭→重开命中 `layer=sqlite`；`ioredis` 可加载。
- 真实 `ioredis` 不可达回退（Electron Node，连接 `127.0.0.1:6399`）：首次 miss 127ms，`store=true` 且 SQLite 条目 1，`redis.connected=false`；`clear` 后文件 69,856 → 49,152 bytes。
- 真实 SenseVoice + 本机 LM Studio `hy-mt2-1.8b` e2e（`e2e-cache-124.js`，英文 7.15s）：首轮 2 次翻译请求，SQLite 2 条；关闭后新引擎实例重播同一 wav **0 请求**、`hits.sqlite=2`、两句均 `layer=sqlite` 命中且译文一致；`clearTranslationCache()` 返回 `{sqliteRemoved:2, redisRemoved:0}`，清空后条目 0。
- 便携 exe 干净 profile 探针：exit=0；`version=1.2.4`；双引擎 ready；默认 `cacheBackend=sqlite` / `redisUrl=""`；字幕弹窗缓存选项/Redis 输入/状态/清空按钮正常，状态文本正确；再次探针通过 IPC 与点击按钮清空成功并显示“已清空翻译缓存”；证据 `release-1.2.4/verify/win-1.2.4-portable-probe.{png,log}`。

### 产物与遗留

- Windows x64：`release-1.2.4/TV-Atlas-1.2.4-win-x64.exe`，418,778,011 bytes，SHA-256 `84C2B8E50104BAD53C5EA9CB5F90570772EA29697021CB017B5B6F3E73155A0E`。
- 1.2.3 及更早旧产物（`release-1.2.3/`、`release-1.2.2/`、`release-1.2.1/`、`release-1.2.0/`、`dist/`、`release-dist/`）未改动。
- 未决：1.2.4 是否创建 GitHub Release 并上传本地测试包、是否构建 Linux/macOS 1.2.4（字幕仍仅 Windows）；1.2.3 同样未发 Release。
- 后续可评估：缓存命中详情面板/按频道清理、可选 Redis 认证/TLS 配置说明、SQLite 缓存加密或自动清理开关、命中率趋势统计。

## 1.2.3 详细记录（2026-12-18）

### 问题与排查

- 用户确认之前分析的优先优化方向（句末提前收句、完整分句翻译），并提出“增加翻译 KV 缓存，同样内容不二次翻译，是否可行”。
- 1.2.2 英文 7.15s 样例虽降到 7 次请求，但部分翻译仍发送未闭合半句，`hy-mt2-1.8b` 在 `called for` 处译成“部落首领呼吁”；用户希望减少半句错译、进一步提前句末出结果，并避免重复台词重复请求。
- 调研结论：
  - 真正的 LLM KV cache 由 LM Studio / llama.cpp 服务端管理，OpenAI 兼容接口没有直接控制字段；系统提示词保持固定前缀可让服务端自行复用 KV。
  - 应用层可用有界翻译结果 LRU 缓存等价实现“同样内容不二次请求”；key 不含上一句上下文以最大化重复命中率，`temperature:0` 下译文基本稳定。
  - 提前收句若只看句末标点（64ms 静音门槛）会被 SenseVoice 每个 partial 自动补的句号误触发，把英文一句切成三段并产生错译；需加入静音门槛。
  - 完整分句不能把末尾自动句号当分句边界，否则会把未说完半句送译；内部闭合分句（逗号/分号/冒号/句内句末标点）可安全送译，无标点长句用长度兜底。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `subtitle.js` | 新增 `extractCompleteClauseSource` / `previewTranslationSource` / `endsWithSentencePunctuation` / `shouldEarlyFinalizePartial` / `createTranslationCache` / `translationCacheKey` 并导出；`REALTIME_VAD` 改为 `silenceEndMs=280`、`partialIntervalMs=280`；`EARLY_FINALIZE_MIN_SILENCE_MS=224`；`CLAUSE_PREVIEW_FALLBACK_TOKENS=12`、`CLAUSE_PREVIEW_FALLBACK_CJK=24`、`TRANSLATION_CACHE_LIMIT=512`；`handleSensePartial` 支持提前收句（`sense early finalize`）与假句号滞留修复；`maybeStartPartialTranslation` 使用完整分句源并查/写部分缓存（`translate partial cache hit`）；`finalizeUtteranceText` 中文直通后先查最终缓存（`translate final cache hit`）并写入最终缓存 |
| `tests/translation-scheduling.test.js` | 新增 5 条单测：完整分句提取、分句预览源门控（terminal-only 拒绝/逗号分句/长句兜底）、句末标点判定、提前收句门槛、LRU 缓存与 key |
| `package.json`、`package-lock.json` | 根版本 1.2.3；三平台 `artifactName` 改为 `TV-Atlas-1.2.3-*`（未改 `node_modules` 内包自身版本） |
| `.gitignore` | 新增 `release-1.2.3/` |
| `HANDOFF.md`、`README.md`、`docs/wiki/**` | 版本、架构、选型、演进、测试发布、迭代记录、Release 说明同步；修正 1.2.2 Release 状态为已发布 |

### 关键取舍

1. **完整分句 vs 整段前缀直译**：整段直译预览快但会猜测未说完半句；完整分句用短句预览延迟换译文自然度。实测英文半句错译消失，翻译请求 7→2；代价是无标点长句不发送部分译文。
2. **末尾句末标点只用于提前收句，不用于部分翻译**：SenseVoice 每个 partial 都自动补句号，直接当分句边界会把 `The tribal chief.` 送译；将该情况判定为 terminal-only clause，部分翻译拒绝，最终解码或 ≥224ms 静音提前收句处理。
3. **提前收句门槛 224ms**：64ms 门槛实测误切一句为三段；224ms（7 帧）既能在自然停顿处更早收句，又避免自动句号误触发；同时静音收句 280ms、部分间隔 280ms。
4. **LocalAgreement 假句号修复**：两个相同 partial 会把尾部自动句号写进 `committedText`，导致后续前缀无法增长（`startsWith` 不成立）；检测新 agreement 等于去尾部句末标点的 committedText 时收缩，恢复增长。
5. **结果缓存 key 不含上下文**：换取循环台词/回看/重复片段最高命中率；同句在不同上下文的代词/语气可能有细微差异，但 `temperature:0` 下可接受。只缓存成功译文，不缓存失败/取消；不随 `resetSession` 清空，按 baseUrl/model 隔离。
6. **KV cache 归属**：应用层不伪造“KV 控制”；在文档中明确区分服务端 KV cache 与应用层结果缓存，两者互补。

### 验证摘要

- 单测：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js` → **18/18 PASS**。
- 真实 SenseVoice + 本机 LM Studio `hy-mt2-1.8b` 英文 e2e（7.15s）：翻译请求 **2 次**（1.2.2 基线 7 次）；仅最终整句请求；最终译文 `部落首领召唤了那个男孩。` / `并给了他50枚金币。`，无半句错译；第二条日志 `sense early finalize chars=41 silence=256ms total=2848ms`；最终结果约 `+4385ms` / `+7649ms`（1.2.2 基线 `+4334ms` / `+7727ms`，存在抖动，第二句约提前 78ms）。
- 日文 e2e：请求 **3 次**（1.2.2 为 5 次）；日志 `sense early finalize chars=11 silence=224ms total=1920ms`；结果正常（`うちの中学は弁当制で。`→`我们中学实行便当制。`，`買う？`→`买吗？`）。
- 缓存两轮 e2e（同一引擎会话播两遍英文 wav）：第一遍 2 次请求；第二遍 1 次请求——第一句命中 `translate final cache hit chars=40`（0 请求立即返回）；第二句因 ASR 识别差异（`gold`→`code`）未命中并正常请求。
- 音乐/语音集成回归：7/7 PASS（纯音乐 0 请求 + 预览、中文直通 0 请求、英文 1 请求、中文+25% 音乐非音乐、Whisper 纯音乐 0 请求、Whisper 英文 1 请求）。
- 打包探针：便携 exe 干净 profile exit=0；`version=1.2.3`；`available=true`、`ready=true`、`engine=sensevoice`；SenseVoice/Whisper 均 ready；默认配置干净；证据 `release-1.2.3/verify/win-1.2.3-portable-probe.{png,log}`。

### 产物与遗留

- Windows x64：`release-1.2.3/TV-Atlas-1.2.3-win-x64.exe`，418,621,695 bytes，SHA-256 `61E9B5894ECD646A2A75A72B8DF2ECD592A04CF91F3A374E737E203F431A1DDB`。
- 1.2.2 发布：GitHub Release `v1.2.2`（release id `487399501`，asset id `899365663`，`state=uploaded`，418,619,203 bytes）；<https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.2.2>。
- 未改动：`release-1.2.2/`、`release-1.2.1/`、`release-1.2.0/`、`dist/`、`release-dist/` 及旧 Release（v1.2.0/v1.1.3）。
- 未决：1.2.3 是否创建 GitHub Release 上传本地测试包、是否构建 Linux/macOS 1.2.3（字幕仍仅 Windows）；未来可评估翻译缓存持久化（注意字幕内容落盘隐私）与命中率统计。

## 1.2.2 详细记录（2026-12-18）

### 问题与排查

- 用户实际使用本机 LM Studio + `hy-mt2-1.8b`（此前分析中的 Qwen4 思考模式问题不是当前配置）。
- 单句基准：`hy-mt2-1.8b` 正常请求首字 20–66ms、整句 90–130ms；重复请求中偶发约 700ms 首字或流中间停顿（raw SSE 显示内容分片到齐后长时间无后续，最后才 `[DONE]`）。
- 7.15s 英文 `test_wavs_en.wav` 端到端（真实 SenseVoice + 流式代理）：约 10 次翻译请求；原文预览后约 0.5–1.0s 出现首版中文；句末最终识别会 abort 部分请求并再翻译一次；多版半句直译连续覆盖，用户感知“改善不明显/不稳定”。
- 提示词对比（当前提示词、精简、口语化、Hy-MT2 官方风格无 system prompt）：速度/质量无明显提升，部分模板输出更生硬；决定本轮不改提示词、不切模型。
- 对比 Qwen4 兼容性背景：Qwen4 默认思考会耗尽 `max_tokens` 导致空译文；请求体加 `chat_template_kwargs: { enable_thinking: false }` 可消除（首字 90–300ms → 37–64ms，6/6 稳定）。LM Studio 接受该字段，对 hy-mt2 无副作用（实测 `reasoningChars=0`）。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `subtitle.js` | 新增 `countPreviewUnits` / `isUsefulPreviewSource` / `hasUsefulPartialIncrement` / `normalizeComparableSource` / `canReusePartialTranslation`；`buildTranslationBody` 增加 `chat_template_kwargs:{enable_thinking:false}`；部分翻译门控与 supersede（`PARTIAL_SUPERSEDE_MIN_AGE_MS=120`）；`lastEmittedTranslation` 去重；`partialFailedSource` 防失败重试风暴；`discardUtterance` 发出 `subtitle-result {discard:true, final:false}`；相关函数导出便于单测 |
| `renderer/app.js` | `onSubtitleResult` 识别 `discard:true`，按 `id` 移除字幕行并更新 UI |
| `tests/translation-scheduling.test.js` | 新增 8 条单测覆盖门控/增量/规范化/复用/请求体/清洗 |
| `package.json`、`package-lock.json` | 版本 1.2.2，三平台 `artifactName` 改为 `TV-Atlas-1.2.2-*` |
| `.gitignore` | 新增 `release-1.2.2/` |
| `HANDOFF.md`、`README.md`、`docs/wiki/**` | 版本、架构、演进、测试、迭代记录、Release 说明同步 |

### 关键取舍

1. **为什么门槛定为英文 ≥2 词、CJK ≥3 单位**：英文 1 个词增量只会造成半句译文反复替换；CJK 3 个单位才形成可译短语，2–3 字碎片（“五十”“うちの”）直译噪声大。曾给英文长单词（≥6 字母）留例外，实测 `The tribal` → `The tribal chieftain` 多触发一次请求（“部落”→“部落酋长”），按 P0“仅 ≥2 英文词”收紧，请求数由 8 降到 7（基线 10）。
2. **为什么 supersede 只在已有可见部分译文时触发**：如果旧请求还没任何译文，abort 后用户仍无内容可看，且新请求也可能遇到同一卡顿；保留旧请求等待首个 token 更稳。若旧请求已有内容而新前缀达到门槛，则立即取消旧请求，避免 700–900ms 卡顿阻塞最新译文。
3. **为什么保留 `partialDone` 才算句末复用**：仅凭流式已出现部分内容不能保证完整响应；只有 Promise 成功完成（`partialDone=true`）且规范化文本一致才复用，避免把截断译文当最终结果。
4. **为什么新增 discard 事件而不用删除已有事件**：渲染层已有 `onSubtitleResult` 通道，复用 `subtitle-result` 加 `discard:true, final:false` 无需修改 `main.js`/`preload.js`；保持 `final:false` 不干扰等待最终结果的测试与逻辑。
5. **VAD 参数保持**：`partialIntervalMs=360`、`silenceEndMs=340` 不变；更激进的 240ms 部分解码此前实测偏噪，且本轮重点是翻译调度而非切句。
6. **句末复用命中率**：真实英/日样例中 LocalAgreement 稳定前缀通常停在句尾最后 1–3 个词之前，`translate final reused partial` 未命中；仅作为边界优化保留并单测覆盖。

### 验证摘要

- 单测：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js` → 13/13 PASS。
- hy-mt2 英文 e2e：请求 10 → 7；首内容 25–46ms、total 37–125ms；最终译文 `部落首领召唤了那个男孩。` / `并给了他50枚金币。`。
- hy-mt2 注入 1000ms 卡顿：日志 `translate partial supersede oldChars=13 newChars=22`，新请求先完成且旧译文未回写。
- hy-mt2 日文 e2e：请求 5 次；短碎片未触发翻译；最终结果正常。
- 音乐/语音集成回归：7/7 PASS（纯音乐 0 请求、中文直通 0 请求、带 BGM 人声正常、Whisper 正常）。
- 打包探针：exit=0；`version=1.2.2`；SenseVoice/Whisper 均 ready；默认配置干净；证据 `release-1.2.2/verify/win-1.2.2-portable-probe.{png,log}`。

### 产物与遗留

- Windows x64：`release-1.2.2/TV-Atlas-1.2.2-win-x64.exe`，418,619,203 bytes，SHA-256 `B699B4E1BD42BCC80F41949F948A1E4196E14FBD7EB115119A80C26ACECAB095`。
- 未改动：`release-1.2.1/`、`release-1.2.0/`、`dist/`、`release-dist/`。
- 收尾（2026-12-18）：本地 1.2.1/1.2.2 提交已整合并推送 GitHub `main`（远端已有等价 1.2.0 文档提交 `d98b4b3`，rebase 后为 `963ae83`/`5b75454`/`251b1d2`，未强推）；内网 Gitea 仓库已按用户要求删除释放空间，本地 `origin` 改指 GitHub；未上传 1.2.1/1.2.2 Release 或 tag。
- 未决：是否创建 1.2.1 / 1.2.2 Release 并上传本地测试包，是否构建 Linux/macOS 1.2.2，待用户决定。
- 补充（2026-12-18，后续轮次）：`v1.2.2` GitHub Release 已创建并上传 Windows 测试包（release id `487399501`，asset id `899365663`）；1.2.1 未发 Release；1.2.3 已在该基础上完成完整分句/提前收句/缓存并本地构建验证。
- 后续可评估：Hy-MT2-7B 或只翻译完整分句（质量优先，增加 0.5–0.8s 延迟）；流式 ASR 稳定前缀滞后时的尾部复用策略；首次请求卡顿的降级提示。

## 1.3.1 详细记录（2026-12-23）

### 问题与排查

- 用户上传收音机 PiP 截图：字幕/“翻译中…”chip 叠在 `Radio Paradise Main Mix` 台名与标题上，确认改为底部独立字幕带。
- 用户追问“预加载缓存的，字幕和翻译没有从缓存读取先做吗”：核对 `subtitle.js` 与 `translation-cache-store.js`：
  - 启动预加载的是 ASR/Smart Turn 模型、825 条短语包/术语表、电台目录缓存；翻译 SQLite 是首次 lookup 惰性打开，内存 LRU 启动为空（首次 lookup 仍会查 SQLite）。
  - partial/final 原本顺序：短语包 → 内存 LRU → Redis → SQLite → LLM；草稿 memoryOnly 不读磁盘；ASR 原文不缓存，缓存的是译文。
  - 发现真实缺口：`startSpeculativeTranslation()` 只查短语包/复用部分译文，随后直接 `runSharedTranslation()` 请求 LLM，没有先查 KV 缓存；重复句在最终解码前仍会白发一次投机请求。日志中 `translate speculative ok` 连续出现即包含此类请求；此前 `cache hit` 仅出现在命中短语包/部分草稿/最终缓存时。

### 落地改动

| 文件 | 改动 |
| --- | --- |
| `renderer/app.js` | `updateSubtitleUI()` 给 `#pipStage` 切换 `captions-active`（不支持字幕时移除）；删除 `line.pending` 显示“翻译中…”chip 分支，仅保留 error chip。 |
| `renderer/styles.css` | Radio PiP 字幕 dock：`.radio-mode .pip-stage.captions-active .radio-stage` 底部 padding 124px（expanded 170px）；`.radio-mode .subtitle-overlay` 贴底全宽深色渐变、隐藏普通 chip、仅显示 active 行、原文/译文各 2 行截断、透明底白字。电视模式不变。 |
| `subtitle.js` | 投机翻译先 `lookupTranslationCache(specCacheKey, candidate, config)`，命中复用并记录 `translate speculative cache hit`，miss 才 `runSharedTranslation()`；`start()` 调 `warmTranslationCache()`，日志 `translation cache preloaded entries=N memory=M layer=sqlite`。 |
| `translation-cache-store.js` | SQLite store 增 `recent(limit)`（按 `last_hit_at DESC, created_at DESC`）；manager 增 `warm(cfg, limit)` 把最近至多 512 条灌入内存 LRU（不改命中/写入计数）。 |
| `tests/translation-cache-store.test.js` | 新增 1 条 `warm()` 单测（2 条持久化 → 重启 warm loaded=2/memory=2 → 首次 lookup memory 命中、sqlite 命中 0）。 |
| `package.json` / `package-lock.json` / `.gitignore` | 版本/artifactName 升 `1.3.1`；忽略 `release-1.3.1/`。 |
| 文档 | 同步 HANDOFF、README、wiki 01/02/03/04/05、新增 `releases/v1.3.1.md`。 |

### 关键取舍

1. 字幕布局选择底部独立字幕带，不做缩小台名/隐藏台标等不确定方案；实测 `overlapPx=0`。
2. 投机翻译保留低延迟优势，只补“先查缓存”；不因缓存可能命中而一律取消投机（新内容仍需低延迟）。剩余 1 次投机 miss 来自 ASR 投机候选与最终词形差异，最终仍会精确命中缓存；后续可选“缓存近邻时跳过投机”，需防误用。
3. 启动预热只载入最近 512 条到内存 LRU，不扫描全库、不改变 TTL/LRU/统计；SQLite 仍保留全部历史条目按 key 精确查询。

### 验证摘要

- 单测：`node --test` → **81/81 PASS**。
- 真实 SenseVoice + 假 OpenAI 流式服务 e2e（工作区 `e2e-spec-cache.js`）：首轮 2 句/3 请求；重启同 dataDir 新引擎日志 `translation cache preloaded entries=2 memory=2 layer=sqlite`；第二轮 2 句均 `translated=true`、新增请求 1 次、`translate speculative cache hit chars=40 layer=memory` 1 次、`translate final cache hit` 2 次；`E2E_SPEC_CACHE_PASS`。
- Windows 1.3.1 便携包探针（`release-1.3.1/verify/win-1.3.1-portable-radio.{png,log}`）：`version=1.3.1`、Radio 500、搜索 jazz 160、`Jazz24` readyState=3、`layout.overlapPx=0`、`captionsActive=true`、`chipDisplay=none`、`consoleErrors=[]`。
- 截图 `release-1.3.1/verify/win-1.3.1-portable-radio.png` 目视：台名在左上、底部独立字幕带显示当前字幕，无遮挡。

### 产物与遗留

- Windows：`release-1.3.1/TV-Atlas-1.3.1-win-x64.exe` 427,073,497 bytes，SHA-256 `5ABAFD456F9575798379244DF2A0068610E4A3EC0732B15BD8751B7D014AB3D7`。
- Linux/macOS 1.3.1 与 GitHub Release 元数据：待构建/发布后回填。
- 未决方向：投机候选近邻缓存跳过；流式 Zipformer 草稿 + SenseVoice 定稿混合；Qwen3-ASR-0.6B 可选高精度后端（详见 wiki 02 第 9 节）。
- 旧 `release-1.2.0`–`release-1.3.0` 全部保留。

## 仓库收尾（2026-12-18）

- 删除内网 Gitea `tv-atlas-extended` 仓库（GET 404 验证释放空间），本地移除指向 Gitea 的旧 `origin` 配置并统一指向 GitHub `https://github.com/fuermos/tv-atlas-extended`。
- GitHub 推送期间 `github.com:443` 被重置、SSH 22 可用；使用临时 repo deploy key 完成推送后立即删除，并核对仓库 keys 为空。
- 文档同步清理当前状态与 Gitea 镜像表述；历史 1.2.0 发布记录保留但标注 Gitea 镜像已删除。产物与旧版本未改动。

## 后续迭代模板

```markdown
## x.y.z 详细记录（YYYY-MM-DD）

### 问题与排查
- 用户反馈 / 复现条件 / 基准数据（模型、硬件、wav、请求数、时间线）

### 落地改动
| 文件 | 改动 |
| --- | --- |

### 关键取舍
1. 方案 A vs B 的实测依据与选择

### 验证摘要
- 单测 / 真实模型 e2e / 回归 / 打包探针（命令、结果、证据路径）

### 产物与遗留
- 文件、大小、SHA-256；旧产物是否保留；未决事项与下一步
```

## 2026-12-23 — v1.3.2（PiP 下方字幕栏 + 顶部国家信息 + 换台保持字幕）
- 目标：字幕/翻译改为 PiP 下方扩展栏（可拖动窗口、换台自动恢复）；TV/Radio 顶部展示中文国家名+英文原名，可点击放大；放弃 Qwen3-ASR。
- 改动：\enderer/index.html\ / \enderer/app.js\ / \enderer/styles.css\；\package.json\ 版本 1.3.2 与 artifactName 模板化。
- 验证：单测 81/81；源码与 Windows 便携包探针均 \overlapPx=0\、国家徽标「美国 United States」、\consoleErrors=[]\；Windows 包 427,074,409 bytes / SHA-256 A4486428CE5F62BD427BC12B3F7FC9AFA68DB53E8779B282848FECEC6CADB3D7。
- 遗留：GitHub Release 与 Linux/macOS 1.3.2 包待补。

## 2026-12-23 — v1.3.3（放大模式字幕居中 + 单行自适应）
- 改动：\enderer/styles.css\ 放大模式只显示当前句、原文/译文居中单行（nowrap/省略）；\enderer/app.js\ 新增 \itExpandedSubtitles\ 自动缩字号适配宽度，并在换句、放大切换、窗口缩放时重算。
- 验证：单测通过；Windows 便携包 427,074,702 bytes，SHA-256 7B175E963FC5C45E18580AD7A3FDA576BDA6777FC09F260B68D065DCCF65F455；探针 version=1.3.3、\overlapPx=0\、\consoleErrors=[]\。
- 遗留：GitHub Release 与 Linux/macOS 1.3.3 包待补。

## 2026-12-23 — v1.3.4（放大模式单行左移跑马灯）
- 改动：\enderer/app.js\ 将放大模式字号自适应改为单行溢出检测；\enderer/styles.css\ 新增 \subtitle-marquee\ 左移动画（定稿句才启动，避免流式 partial 反复重置；收起仍为两行省略）。
- 说明：翻译缓存已落地但只缓存文本翻译，不是音频/字幕缓存；实时音频无法提前生成字幕，只能降低 ASR 与翻译延迟。
- 产物：Windows 便携包 427,075,043 bytes，SHA-256 AE0D45497BDE76C538251BD60E9A2B5FCFEEF69089EFC238228357F1AD3FE740；单测通过。

## 1.4.0（2026-12-23）外置 ASR 选项 + 字幕设置按钮移到主窗口
- 字幕识别模式新增 `external`（外置 ASR · OpenAI 兼容 `/v1/audio/transcriptions`），可填接口地址、模型名（默认 `Qwen3-ASR-0.6B`）、可选 API Key；本机不加载 Qwen3/Whisper，音频按句末整段 WAV(16k mono) 发送；不请求 partial。
- 字幕设置按钮从 PiP 标题栏移到主窗口顶部工具栏（随机台右侧）；字幕/翻译开关仍在 PiP 内。
- 验证：node 语法检查、全量 node:test 通过（fail 0）；Windows 便携包 427,076,335 bytes，SHA-256 `C91A7003377FE41C81755ECAE290E6AB19B7DDA4432631908204AFA2EE1DA69F`。
- 产物：`release-1.4.0/TV-Atlas-1.4.0-win-x64.exe`。未提交/未发布 GitHub；旧版本产物未动。

## 1.4.1（2026-12-23）字幕显示二选一 + 悬浮窗可关 + 最左语言标签
- 字幕设置“字幕显示方式”改为单选：`内置字幕` / `悬浮字幕窗`，互斥显示；选悬浮窗时画中画内不再渲染内置字幕 dock。
- 悬浮窗右上角新增 ×，点击会关闭悬浮窗（销毁窗口）并切回内置字幕，同时通知主窗口同步配置；关闭模式由 hide 改为 destroy，避免管不掉。
- 内置字幕和悬浮字幕最左侧新增检测语言徽标（中文 / EN / 日本語 / 한국어 等短标签，音乐行不显示）。
- 验证：node 语法检查通过、全量 node:test 81 pass / 0 fail；Windows 包 427,078,217 bytes，SHA-256 `6F76ED6E499076117215731D4BA86B994C36948ACD4D4C3ECDD934F3C63943E7`。

## 1.5.0（2026-12-25）台标代理缓存 + Linux/macOS 瘦身 + 外置 ASR 连接测试 + 上游兼容
- 台标/电台图标改走主进程 `/artwork` 代理与磁盘缓存：逐跳公网 DNS 固定、3 跳重定向、8s、1MiB、1024px、PNG/JPEG/GIF/非动画 WebP，拒绝 SVG/HTML；CSP `img-src` 收紧；桌面与 Web 均可路由。
- 字幕模型改为仅 Windows 打包；Linux AppImage 375MB→128MB，macOS zip 363/359MB→124/119MB；workflow Linux/macOS 不再拉模型。
- 外置 ASR 设置新增连接测试按钮（0.5s 测试音频/12s 超时/结果与错误提示）；`subtitle:test-asr` IPC。
- 吸收上游：放大国界更清晰、媒体失败具体原因、Radio Browser 每镜像 3 次重试、空 `url_resolved` 回退原始 URL、焦点/减少动画/ARIA；`core.js` 版本改用 package.json。
- 修复 1.4.1 遗留的无效 `package-lock.json` 并重新生成（`npm ci` 可安装）。
- 验证：node:test 86 pass / 0 fail；Windows 源码与 win-unpacked 探针通过；Linux AppImage headless 通过（version=1.5.0、radio=500、台标代理加载、SSRF 403、无模型目录）；macOS x64/arm64 zip 完整性与结构检查通过。
- 产物：`release-1.5.0/` 四平台包（Windows 427,085,990 bytes SHA-256 `40F4F4D2…CE3F8A`；Linux 128,368,685 `39D85426…102A1E`；macOS x64 123,649,128 `7A5FA366…FC275C`；macOS arm64 119,498,292 `6A422A74…62B1EA`）。详见 [releases/v1.5.0.md](releases/v1.5.0.md)。
- 发布：main 推送至提交 `8e741fc141ca26053f3720508f17ba90dc308192`（临时 deploy key 已删除，`DEPLOY_KEYS_REMAIN=0`）；GitHub Release `v1.5.0` release id `496753632`，tag 指向同一提交；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows asset id `937524290`、Linux `937533164`、macOS x64 `937535221`、macOS arm64 `937537494`；旧 Release 与 `release-1.2.0`–`release-1.4.1` 全部保留；发布元数据已回填 HANDOFF/README/wiki 并二次提交推送。

## 1.6.0（2026-12-25）Linux/macOS 实验性外置 ASR 采集 + GitHub Actions CI + 高对比主题（本地候选，未发布）
- 目标：落地 2026-12-25 上游巡检日报 P1 建议，不扩展到 P2 大项。
- Linux/macOS 实验性字幕：`subtitle.js` 新增 `crossPlatformCapture`（默认 false）、`isLocalAsrSupported()`、`getSubtitleCaptureAvailability()`；非 Windows `resolveEngineName` 恒为 `external`，`getStatus` 给出引导/就绪状态与 `externalOnly/captureExperimental/platform`；`main.js` Linux 启用 `PulseaudioLoopbackForScreenShare`、macOS 启用 `ScreenCaptureKitAudio,ScreenCaptureKitStreamPickerSonoma`，`configureDisplayMedia` 仅 Windows 或开启实验开关时允许系统音频采集，`app.whenReady()` 全平台调用 `subtitleEngine.start()`（非 Windows 仅预热翻译缓存）；`preload.js` 全平台暴露字幕设置；`renderer/app.js` / `index.html` 新增跨平台开关区、强制外置模式、禁用内置选项、AudioContext 采样率回退与权限提示。
- CI 与测试：新增 `.github/workflows/ci.yml`（push main / PR；ubuntu/windows/macos + Node 22；`npm ci` + `npm run lint:syntax` + `npm test`）；`package.json` 新增 `lint:syntax` 脚本并升至 1.6.0；新增 `tests/subtitle-platform.test.js` 4 条。
- 高对比主题与可访问性：新增第 7 套主题 `contrast`（纯黑底 / 白字 / `#ffe14d` 强调色 / 3px 黄色 focus-visible 环）；帮助页补充 Tab/Shift+Tab 与 Enter/Space 说明。
- 验证：Windows Node 22 单测 90 pass / 0 fail，`lint:syntax` 通过；Linux Docker `node:22-slim` 89 pass / 0 fail / 1 skipped；Windows 源码探针通过（version=1.6.0、7 主题含 contrast、Windows 隐藏跨平台字段、帮助页 22 行、consoleErrors=[]）；Linux AppImage headless 探针通过（version=1.6.0、platform=linux、跨平台字段/禁用内置选项/初始引导错误/保存后 ready、状态“外置 ASR 就绪 · 实验性系统音频采集已开启”、无模型目录）；macOS 两 zip Info.plist=1.6.0、无模型、app.asar 含新代码（1,722,511 bytes）。
- 产物：`release-1.6.0/` 四平台包（Windows 427,088,250 `010FB5A6…0238ED`；Linux 128,368,633 `4CD83066…17C03D`；macOS x64 123,651,129 `ACCBA792…9F1F369`；macOS arm64 119,500,293 `A520EFA7…0B8BCF13`）。详见 [releases/v1.6.0.md](releases/v1.6.0.md)。
- 状态：本地候选版，未提交 git、未推送、未发 GitHub Release，等待验收；旧版本与旧产物全部保留。

## 1.7.0（2026-12-25）多语言翻译 + Edge TTS + 自定义 M3U/EPG/拨测 + 模块化（本地候选，未发布）
- 目标：完整落地 1.7.0 方案：10 种翻译目标语言、Edge TTS 朗读译文与语料缓存/连续去重/音乐跳过/预取、翻译 429/503 重试、WebVTT 导出与历史校对、自定义 M3U、XMLTV EPG、流地址拨测、大列表优化、`renderer/app.js` 拆分；暂不实现项（3B 延迟同步、多画面、签名公证、真实系统采集实测、临时文件清理）登记 TODO。
- 渲染器：`tv-utils.js`、`tts-player.js`、`library-tools.js` 拆出；`app.js` 接入 TTS、目标语言、历史编辑器、自定义源面板、EPG 当前/下一行、流拨测与 rAF 列表节流。
- 主进程/模块：`subtitle.js` 多语言 prompt/缓存 key/直通/重试；新增 `tts-engine.js`（Sec-MS-GEC v2 token）、`tts-cache-store.js`（100MB/30 天 LRU）、`stream-probe.js`（SSRF 防护拨测/文本拉取）、`epg:fetch` 与 `tts:*` IPC、`customStations`/`epgUrl` 持久化、WebVTT 导出；`package.json` 1.7.0 并补全 build.files/lint:syntax。
- 验证：Windows `npm test` 103 pass / 0 fail；Linux Docker 102 pass / 0 fail / 1 skipped；Windows 源码与打包版探针通过（真实 Edge TTS 试听 22,032 bytes、M3U/EPG/拨测/历史编辑器正常、`exceptions=[]`）；Linux AppImage headless 探针与 asar 检查通过；macOS x64/arm64 zip Info.plist=1.7.0、asar 含新模块与 ws。
- 产物：`release-1.7.0/` 四平台包（Windows 427,158,785 `CF02F72F…EC3253`；Linux 128,442,463 `237182C4…4BC4E11C`；macOS x64 123,724,095 `C40BD715…D72BE01`；macOS arm64 119,573,259 `D0841FF7…09F0F72E`）。详见 [releases/v1.7.0.md](releases/v1.7.0.md)。
- 状态：本地候选版，未提交 git、未推送、未发 GitHub Release；1.6.0 与旧产物保持保留。

## 1.7.1（2026-12-25）播报门控 + 重复词抑制 + 原声归零 + 系统本地 TTS + 跟读提速（本地候选，未发布）
- PIP 新增「播报 开/关」小开关，仅字幕+翻译同时开启才可开启；关闭字幕/翻译自动停播并持久化关闭；设置复选框同门控。
- 朗读前折叠重复词/短语（保留中文叠词），重复句仍去重；字幕设置新增原声音量滑块与「原声 0」，播放器控制栏新增 `0` 按钮。
- TTS 待播队列改 latest-wins 1 条，播报中可节流预取下一句；新增「系统本地语音」引擎与音色列表/试听（本机中文 3 音色 Huihui/Kangkang/Yaoyao）。
- 验证：Windows 107 pass / 0 fail；Linux 106 pass / 0 fail / 1 skipped；Windows 源码/打包版探针通过；Linux/macOS asar 1.7.1 含新字段、无模型；macOS Info.plist=1.7.1。
- 产物：`release-1.7.1/` 四平台包（Windows 427,164,264；Linux 128,446,601；macOS x64 123,729,234；macOS arm64 119,578,398），详见 [releases/v1.7.1.md](releases/v1.7.1.md)。
- 状态：本地候选，未提交/未推送/未发布；流式 TTS 首包播放列为后续 TODO。

## 1.7.2（2026-12-25）修复 Whisper 语种误判导致原始语言字幕丢失（本地候选，未发布）
- 用户截图反馈原始语言字幕丢失；日志/缓存定位为 Whisper base 将日语误判为 `zh` 并锁定 `sessionLanguage`，中文直通跳过翻译后悬浮窗去重只剩怪异中文。
- `subtitle.js` 新增 `shouldUseSenseLanguageFallback`：Whisper 报 zh 时用同段 PCM 的 SenseVoice `ja/ko/en/yue` 文本与语言回退；仅在纠偏后或置信度 ≥1.5 时锁定会话语言；Whisper 日志补 `correctedFrom/conf/sense`；新增 1 条单测。
- 验证：Windows 108 pass / 0 fail；Linux 107 pass / 0 fail / 1 skipped；`test_wavs_ja.wav` SenseVoice 实测 `language=ja`；Windows 源码/打包版探针 `version=1.7.2` 全通过；Linux/macOS asar 含新函数、无模型；macOS Info.plist=1.7.2。
- 产物：`release-1.7.2/` 四平台包（Windows 427,164,847；Linux 128,446,585；macOS x64 123,729,798；macOS arm64 119,578,962），详见 [releases/v1.7.2.md](releases/v1.7.2.md)。
- 状态：本地候选，未提交/未推送/未发布。

## 1.8.0（2026-12-26）安全加固 + 源健康度 + EPG 刷新 + ASR/TTS 看门狗 + 双细节地图 + 可访问性（本地候选，未发布）
- 按 2026-12-26 巡检日报 P0/P1/P2 建议落地：
  - 安全：流式限长读取（流拨测 / HLS 播放列表 / 外置 ASR）、SSRF 保留段与 IPv6/NAT64/非法主机拒绝、XMLTV 拒绝 DTD/ENTITY、M3U 4MB/XMLTV 12MB 上限、数字实体码点保护、安全响应头、Edge WS/音频大小上限；`overrides` 升级 `sharp@0.35.6`、`tar@^8.2.1`，生产依赖漏洞归零。
  - 源健康度（新模块 `renderer/source-health.js`）：连续失败 2 次进入 30 分钟→24 小时→7 天阶梯冷却，成功恢复，上限 500 条持久化，上一台/下一台跳过冷却、手动仍可重试，列表显示剩余冷却，自定义源弹窗可重置。
  - EPG 状态机与自动刷新：`idle/loading/ok/empty/error`，失败保留旧节目单并显示原因，自定义源弹窗「立即刷新」，每小时自动刷新，XMLTV 被拒明确提示。
  - 看门狗：ASR worker 加载/请求超时后终止重启（5 分钟最多 3 次，成功后清零）；TTS 播放超时自动跳过当前句，避免队列卡死。
  - 双细节地球仪地图（上游 `c559a6e`：1:50m + 1:110m，两国界文件各 177 features）；界面字号 100/115/130%；列表可聚焦与 `aria-activedescendant`、搜索 `aria-label`、外置 ASR 协议引导。
  - CI：新增 Linux Electron 探针 `tools/electron-smoke.js` 与生产依赖 `npm audit` job。
- 验证：Windows 116 pass / 0 fail；Linux 115 pass / 0 fail / 1 skipped；Windows 源码与打包版 Electron 探针通过；UI 探针通过并复验主题弹窗无横向滚动条；Linux/macOS 三份 asar 815 文件且无模型；macOS Info.plist=1.8.0、zip 完整。
- 产物：`release-1.8.0/` 四平台包（Windows 427,725,316B；Linux 145,379,945B；macOS x64 139,910,123B；macOS arm64 135,759,287B），详见 [releases/v1.8.0.md](releases/v1.8.0.md)。
- 状态：本地候选，未提交/未推送/未发布；Linux/macOS 体积较 1.7.2 增加约 12–17MB（主要来自 sharp 0.35.6 原生 libvips），记 TODO 评估裁剪；DNS pinning TOCTOU、按需字幕模型下载、TTS 流式首包与延迟基准、2×2 多画面、打包冒烟、签名/公证保留 TODO。
## 1.9.0（2026-12-27 构建，2026-12-28 发布）URL 凭据脱敏 + 按主机限流/429·503 退避 + DNS pinning 收尾（已发布）
- 按 2026-12-27 巡检日报 P1 建议实施：新增 `renderer/url-safety.js`，自定义源状态/错误/最终地址/导入标签、EPG 状态与错误、拨测结果、调试快照与诊断 JSON 全部脱敏；新增「复制脱敏诊断信息」按钮与提示行；主进程调试 console 日志接入 `redactText`；可编辑输入框与持久化地址保留原值。
- 新增 `network-guard.js`：每主机并发/启动间隔/冷却队列、`Retry-After`（150ms–8s）、`pinnedRequest` 固定连接地址。`stream-probe.js` 流拨测/EPG 每主机 2 并发/250ms，429/503 最多重试 2 次并冷却；`server/core.js` 的 `/stream` 每主机 6 并发，429/503 仅冷却不重试；UA 更新为 `TV-Atlas/1.9`。
- DNS pinning 收尾：`assertPublicHost`/`resolvePublicHost` 返回规范化地址列表，`pinnedRequest` 用自定义 `lookup` 固定 TCP 连接，重定向逐跳重新校验（最多 4 跳），保留桌面 VPN fake-IP 放行；固定请求使用 HTTP/1.1 独立连接与 identity 编码。
- 验证：Windows 122 pass / 0 fail、lint 通过、生产依赖 audit 0；Linux Docker 121 pass / 0 fail / 1 skipped；Windows 源码与打包版 Electron 探针通过（新增 `TVUrlSafety`/`copyDiagBtn` 检查）；`probe-1.9.0-ui.js` 通过且 `leak=false`；Linux/macOS 三份 `app.asar` 817 文件、版本 1.9.0、含新模块、无字幕模型，macOS `Info.plist=1.9.0` 且 zip 完整。
- 产物：`release-1.9.0/` 四平台包（Windows 427,730,190B `8661DEC4…EB01E4B`；Linux 145,384,042B `AD9CD9FF…FA2C6EA7`；macOS x64 139,915,181B `BFA65933…C5DA161B`；macOS arm64 135,764,345B `D1EC6EC9…E88FC8AC`）。详见 [releases/v1.9.0.md](releases/v1.9.0.md)。
- 发布：提交 `9cd186fe3ea609593ef1eeedfd8e33d8578619e7` 已推送至 main；GitHub Release `v1.9.0`（release id `500203128`，发布时间 `2026-12-28T01:16:45Z`）四平台资产已上传并核验 digest：Windows asset id `955437263`、Linux `955443259`、macOS x64 `955445786`、macOS arm64 `955448104`；旧 Release 与旧产物全部保留。
- 状态：已发布；远端旧构建目录与 `node:22-slim` 镜像清理待确认；后续 TODO 见 HANDOFF/v1.9.0 发布说明。

## 1.10.0（2026-12-28）外置 ASR 诊断 + 台标代理缓存治理 + 多线路回退 + Regional + CI 打包校验（本地候选，未发布）
- 外置 ASR：`subtitle.js` 抽离端点校验、HTTP 状态分类、网络错误细分等纯函数；`testExternalAsr` 返回结构化诊断（状态码、耗时、模型、请求/响应字节、空转写、9 类 errorKind 与中文 hint，endpoint/错误脱敏），支持 100–60000ms 超时；设置弹窗新增「复制 ASR 诊断」按钮，诊断 JSON 不含 API Key/原始带凭据 URL。
- 台标代理缓存：`artwork-proxy.js` 新增 64MB/500 条 LRU 淘汰（`cacheStats/pruneCache`）、同 href single-flight、失败回退 stale；Web bridge 补 `artworkUrl`，`artworkSrc` 强制走代理并 fail-closed；列表行与播放器台标统一走代理，失效自动隐藏容器。
- URL 安全与多线路：目录/M3U/持久化统一拒绝传凭据、非 http(s)、空白控制符反斜杠与超长地址；M3U 按 tvg-id/名称合并同频道不同 URL 到 `mirrors`（最多 6 条），目录 streams/电台原始 url 同步保留镜像；`stationSources` 合并主+镜像；播放器支持 `sourceIndex` 自动回退下一线路，全部失败提示「所有 N 条线路均失败」，列表/播放器显示线路计数。
- Regional：流拨测识别 403/451，HLS fatal error 与直连失败二次拨测确认后标记健康度 regional（不改冷却阶梯）、列表警示色与「地区受限（Regional）」文本、源健康度计数与诊断快照，成功播放清零。
- CI：三平台 test 矩阵运行 Electron 探针；新增 `package-windows` job（占位模型目录 → `electron-builder --win --dir --x64` → 无依赖 asar 校验 `tools/verify-package.js` → 打包版 smoke）；`tools/electron-smoke.js` 新增 4 项检查；新增 `tests/v1100-features.test.js` 8 条，`tests/radio-core.test.js` 增补 mirrors 断言；`package.json` 升至 1.10.0。
- 验证：Windows `lint:syntax` 通过、`npm test` 130 pass / 0 fail、`npm audit --omit=dev` 0 漏洞；源码与打包版 smoke 均 `ok:true`；`verify-package.js` 通过（1.10.0、688 files、无模型）；Linux Docker `node:22-slim` 129 pass / 0 fail / 1 skipped，AppImage 与 macOS x64/arm64 zip 构建成功（首次 7zip 下载超时，改用 npmmirror 完成）；三份 asar 817 files、版本 1.10.0、无模型，macOS Info.plist=1.10.0 且 zip 完整。
- 产物：`release-1.10.0/` 四平台候选包（Windows 427,737,189B `1A533EA6…DCB69B4C`；Linux 145,392,293B `4FA4E063…D4C398BB`；macOS x64 139,922,109B `5D206DA0…8651C5`；macOS arm64 135,771,273B `1B745B9F…5A3E07B3`），旧 `release-1.2.0`–`release-1.9.0` 全部保留。
- 状态：已提交并推送 GitHub `main`（源码提交 `2246581`，文档状态更新 `2dabfa6`），尚未发 GitHub Release；CI 已在 GitHub Actions 首跑通过（run `52206379784`，5/5 jobs success）；远端 `/tmp/tv120-build` 旧目录与 Docker 镜像清理待用户确认。

## 1.11.0（2026-12-28）字幕样式设置与实时预览（已发布）
- 选型：TODO 中的「字幕显示模式/样式实时预览」作为本轮体验迭代；保留 v1.10.0 全部能力并补齐字幕样式配置。新增 `renderer/subtitle-style.js`（UMD：默认值/归一化/CSS 变量/inline·overlay 预览模型/applyVars）。
- 后端配置：`subtitle.js` `DEFAULT_SUBTITLE_CONFIG` 新增 `inlineFontSize:15`、`subtitleBackgroundOpacity:0`、`subtitleOutline:0`、`subtitleMaxLines:2`；`sanitizeSubtitleConfig` 清洗（字号 12–32 取整、背景不透明度 0–0.9 两位小数、描边 0–4 半步进、行数 1–3 取整）并支持旧配置 fallback。
- UI 与实时预览：字幕设置弹窗新增 4 控件 + 复用真实字幕样式的预览框 + 预览 meta + 「恢复默认样式」；`renderer/app.js` 新增回填/预览/保存/事件/实时应用，滑块与下拉监听 `input` 与 `change`；`renderer/styles.css` 将字号、背景不透明度、描边与行数变量应用到内置字幕、expanded 视图和预览框；`main.js` `overlayRenderConfig` 透传 `outline`/`maxLines`，`renderer/overlay.html`/`overlay.js` 同步悬浮窗描边与最大行数。
- 测试：新增 `tests/v1110-features.test.js` 6 条；`tools/electron-smoke.js` 新增字幕样式模块/预览/控件检查；Windows `lint:syntax` 通过、`npm test` 136 pass / 0 fail、`npm audit --omit=dev` 0 漏洞；源码与打包版 smoke 均 `ok:true`；`verify-package.js` 通过（1.11.0、689 files、2,230,030 bytes、无模型）；Linux Docker `node:22-slim` 135 pass / 0 fail / 1 skipped，AppImage 与 macOS x64/arm64 zip 构建成功；三份 asar 818 files、版本 1.11.0、含 `renderer/subtitle-style.js`、无模型，macOS `Info.plist=1.11.0` 且 zip 完整。
- UI 探针：`probe-1.11.0-ui.js` 验证初始值 15/0/0/2、内置预览 24px/40%/2px/3 行计算样式、悬浮窗预览 30px/70%/隐藏原文、恢复默认、保存 20px/30%/1.5px/3 行重开回填及 `#subtitleOverlay` 实时变量 `20px/0.3/1.5px/3/184px`；`ok:true`、`exceptions:[]`；截图 `verify-1.11.0-subtitle-style.png` 目视确认。
- 产物：`release-1.11.0/` 四平台包（Windows 427,740,514B `9C266073…C11B1E`；Linux 145,396,317B `85F4CF3A…6F1639E`；macOS x64 139,925,429B `9F50D4E5…15BFCA`；macOS arm64 135,774,593B `B1F95CA2…E0579C`），旧 `release-1.2.0`–`release-1.10.0` 全部保留。
- 发布：源码提交 `c3138f9fba866f46f85bfa75d51f000cb34358da` 已推送 `main`；GitHub Release `v1.11.0` 已发布（release id `500254240`，发布时间 `2026-12-28T02:23:51Z`，tag 指向上述提交）；四平台资产均 `state=uploaded` 且 API digest 与本地一致：Windows asset id `955717390`、Linux `955727222`、macOS x64 `955730405`、macOS arm64 `955733100`；GitHub Actions CI run `52209106154`（head `c3138f9`）5/5 jobs success；远端 `/tmp/tv120-build` 旧目录与 Docker 镜像清理待用户确认。

## 1.12.0（2026-12-29）渲染器拆分 + 内置 ASR 自检与脱敏诊断 + SSRF 加固（已发布）
- 背景：按 2026-12-29「TV Atlas 每日上游与同类项目巡检」P1 建议实施，用户要求「改进建议继续做，旧镜像清理」。
- 渲染器拆分：新增 `renderer/subtitle-diagnostics.js`（UMD `TVSubtitleDiagnostics`：`sanitizeExternalAsrResult`/`sanitizeBuiltinAsrResult`/`formatBuiltinAsrSummary`/`buildAsrDiagnostics`/`formatSubtitleCacheStats`/`formatTtsCacheStats`）、`renderer/custom-source.js`（UMD `TVCustomSource`：`createCustomSourceController(ctx)` 迁出自定义 M3U/XMLTV EPG/流拨测）、`renderer/view-helpers.js`（UMD `TVViewHelpers`：`radioGlowColor`/`playerStatusText`/`countryDisplayParts`/`describeMediaError`/`CONTROL_SECTIONS`/`buildHelpHtml`）；`app.js` 5,159 行→4,473 行、223,877B→199,249B；`index.html` 脚本顺序与 `verify-package.js`/`electron-smoke.js`/`lint:syntax` 同步。
- 内置 ASR 自检与脱敏诊断：`subtitle.js` 新增 `BUILTIN_ASR_SELFTEST_*` 常量、`makeBuiltinSelfTestTone`/`inspectModelFileList`/`classifyBuiltinProbeError`、`builtinModelFilesReport`/`runIsolatedBuiltinProbe`/`normalizeBuiltinProbe`/`formatBuiltinSummary`/`runSmartTurnProbe`/`runBuiltinSelfTest`/`testBuiltinAsr`，`createSubtitleEngine` 支持测试注入与并发保护；`main.js`/`preload.js` 新增 `subtitle:test-builtin-asr` IPC；字幕设置新增 `#subtitleAsrToolsRow`、内置自检/复制诊断按钮与结果节点；诊断采用白名单脱敏。
- 安全加固：`network-guard.js` 共享 IPv4/IPv6 公网判定并导出 `isPublicIp/isPublicIPv4/isPublicIPv6`，IPv6 仅允许 `2000::/3` 公网单播并封禁映射/6to4/NAT64/Teredo/文档/ULA/link-local 等；`stream-probe.js` 归一化尾点主机名并拒绝 `localhost.`/`.local.`/`.internal.`/`.home.arpa.`，重定向逐跳校验与 DNS 固定；`artwork-proxy.js` 改用共享判定并增加 `requestImpl` 测试注入；新增 `tests/v1120-security.test.js` 8 条、`tests/v1120-features.test.js` 7 条。
- 验证：Windows `lint:syntax` 通过、`npm test` 151 pass / 0 fail / 0 skipped、`npm audit --omit=dev` 0 漏洞；源码/打包版 Electron smoke 均 `ok:true`、`exceptions:[]`；`verify-package.js` 通过（1.12.0、692 files、2,260,916 bytes、无模型）；真实模型自检 3/3（6197ms）；UI 探针 `probe-1.12.0-ui.js` 通过（自检 3/3 4951ms、诊断无路径/绝对路径泄露、自定义源弹窗正常）；Linux Docker `node:22-slim` 150 pass / 0 fail / 1 skipped，AppImage 与 macOS 两 zip 构建成功；三份 asar 821 files、版本 1.12.0、无模型，macOS `Info.plist=1.12.0` 且 zip 完整；四平台本地 SHA-256 与远端一致。
- 远端清理：删除 50 主机 `node:20-slim`（ID `9da6b4e352d0`，约 200MB）与 `/tmp/tv120-build/proj-1.8.0`–`proj-1.11.0` 及旧源码包/脚本/日志/校验文件；保留 `node:22-slim`、`proj-1.12.0` 及其他项目全部镜像，未全局 prune；根分区已用 31G→24G、可用 29G→36G。
- 产物：`release-1.12.0/` 四平台包（Windows 427,748,938B `7C2DCEB7…96A5364E8`；Linux 145,404,655B `68DA915C…501605947`；macOS x64 139,934,056B `7FBF130E…A780FC46A`；macOS arm64 135,783,220B `60163078…9F0509`），旧 `release-1.2.0`–`release-1.11.0` 全部保留。
- 发布：源码提交 `7dd7226b153ad68d62af717c5b3fd7fc5ed9e6af` 已推送 GitHub `main`；GitHub Release `v1.12.0` 已发布（release id `501771017`，发布时间 `2026-12-29T02:36:26Z`，tag 指向上述提交），四平台资产均 `state=uploaded` 且 API digest 与本地一致：Windows asset id `962312018`、Linux `962308872`、macOS x64 `962305520`、macOS arm64 `962301841`；GitHub Actions CI run `52434123889`（head `7dd7226`）5/5 jobs success；旧 Release 与旧产物全部保留。

## 1.13.0（2026-12-31）CI 跨平台打包校验 + 播放/字幕设置拆分 + 直连失败代理重试（已发布）
- 背景：按 2026-12-31「TV Atlas 每日上游与同类项目巡检」P0 建议实施三项：CI Linux/macOS 打包校验与 mock HLS 故障切换 E2E、继续拆分 `renderer/app.js`、非 HLS 公网直连失败同源 `/stream` 代理重试一次并支持频道右键复制脱敏地址。
- CI 与打包校验：`.github/workflows/ci.yml` 新增 `package-unix` 矩阵（`ubuntu-latest` 构建 `--linux --dir --x64`、`macos-latest` 构建 `--mac --dir`），每平台 `npm ci` → build → `node tools/verify-package.js` → 主应用可执行文件写入 `SMOKE_EXE` → Linux `xvfb-run -a node tools/electron-smoke.js` / macOS `node tools/electron-smoke.js`；`tools/verify-package.js` 新增跨平台 `resolveAsarPath()`（`ASAR_PATH` 优先，自动发现 win/linux/mac asar），必需条目新增 `/renderer/playback-controller.js`、`/renderer/subtitle-settings.js`；macOS 可执行解析用 `find ... -maxdepth 3 -type d -name '*.app'` 避免误取 Helper 子进程。
- 渲染器拆分：新增 `renderer/playback-controller.js`（UMD `TVPlaybackController`，588 行/23,800B：导出 `createPlaybackController`/`decidePlaybackFailure`/`youtubeId`，管理视频/hls.js/镜像故障切换/YouTube/健康记录/自动播放与定时器/脱敏 trace，最多 80 条 trace 不含 URL；返回 `getSourceState()`/`getTrace()`/`clearTrace()`）；新增 `renderer/subtitle-settings.js`（UMD `TVSubtitleSettings`，1,088 行/50,727B：字幕弹窗回填保存测试、样式预览/重置/应用、TTS 语音缓存试听、字幕历史编辑器、内置/外置 ASR 测试、脱敏诊断复制及事件绑定）；`index.html` 在 `view-helpers.js` 后、`tts-player.js`/`app.js` 前加载；`app.js` 4,473 行/199,249B → 3,469 行/143,780B（约 -22% 行数）。
- 直连代理重试与右键复制：`renderer/url-safety.js` 新增 `isLikelyPublicStreamUrl`（拒绝非 http(s)、凭据、控制符、超长、localhost/*.local/*.internal/*.home.arpa、单标签主机名、私有/保留 IPv4/IPv6，主进程 `/stream` 仍做权威 DNS+公网校验）；`decidePlaybackFailure` 返回 `proxy-retry` → `failover` → `final`，`handleStreamError` 对 `proxy-retry` 调用 `startPlayback(... viaProxy:true)` 仅重试一次并保留 `regional` 标记；`index.html` 新增 `#rowContextMenu`/`#rowCopyUrlBtn`，`styles.css` 菜单样式，`view-helpers.js` 新增 `copyableStationUrl`，`app.js` 处理右键/键盘打开、Escape/外部关闭、复制 `redactUrl` 首线路地址并在 1.2s 后关闭；调试 API 新增 `playbackTrace()`/`clearPlaybackTrace()`。
- 测试：新增 `tests/v1130-features.test.js` 9 条；`tools/electron-smoke.js` 新增模块/右键检查与 CDP `Fetch.enable` 本地 mock HLS/direct E2E（`mock-hls-1` 403 故障切换 0→1 且 regional、`mock-direct` 503→relay 502 trace 两次请求；不依赖外网、不改主进程 SSRF 策略）；`package.json` `tar` override 升至 `^8.2.3`；Windows `lint:syntax` 通过、`npm test` 160 pass / 0 fail / 0 skipped、`npm audit --omit=dev` 0 漏洞；源码与打包版 smoke 均 `ok:true`、`failures:[]`、`exceptions:[]`；`verify-package.js` 通过（1.13.0、694 files、2,285,426 bytes、无模型）；UI 探针 `probe-1.13.0-ui.js` `ok:true`、`exceptions:[]`（冷启动复制文案 350ms 偶发抖动，复测通过）；Linux Docker `node:22-slim` `lint:syntax` 通过、`npm test` 159 pass / 0 fail / 1 skipped（共 160），AppImage 与 macOS 两 zip 构建成功；三份 asar 695 files、版本 1.13.0、823 entries、Info.plist 1.13.0、含新模块、无模型、无 smoke probe；macOS zip `unzip -tq` 无错误；本地下载 SHA-256 与远端一致。
- 产物：`release-1.13.0/` 四平台包（Windows 427,757,872B `70DF2FA1…2784F96`；Linux 145,412,703B `8719FDC7…F580EBDC`；macOS x64 139,940,252B `3FE56D9F…8302458`；macOS arm64 135,789,416B `89D76D48…DB52C6B9`），旧 `release-1.2.0`–`release-1.12.0` 全部保留。
- 发布：源码提交 `19e434b4c8ddb542de551fe1b97874d6d918acfe` 已推送 GitHub `main`；GitHub Release `v1.13.0` 已发布（release id `504741103`，发布时间 `2026-12-31T01:07:01Z`，tag 指向上述提交），四平台资产均 `state=uploaded` 且 API digest 与本地一致：Windows asset id `975126234`、Linux `975134765`、macOS x64 `975137601`、macOS arm64 `975139891`；GitHub Actions CI run `52875915799`（head `19e434b`）7/7 jobs success（Dependency audit、Ubuntu/Windows/macOS Test、Windows Package + asar smoke、Linux/macOS Package + asar smoke）；旧 Release 与旧产物全部保留。
- 构建环境与保留：复用 50 主机既有 `node:22-slim` 镜像；本轮未删除旧构建目录/旧镜像（`/tmp/tv120-build` 等保留待确认），未执行全局 prune；`verify-1.3.2-layout.png` 未跟踪历史文件保留未提交。

## 1.14.0（2027-01-01）外置 ASR 验收 CLI + 多线路测速优选 + Radio Browser 契约守卫（已发布）
- 背景：按 2027-01-01「TV Atlas 每日上游与同类项目巡检」改进建议实施：P0 外置 ASR 连接验收 CLI 与脱敏回归；P1 多线路测速质量评分与自动优选；P2 Radio Browser API 契约守卫与继续拆分渲染器右键菜单逻辑。
- 外置 ASR 验收：新增 `tools/asr-connection-check.js`（155 行）与 `npm run asr:check`，复用 `subtitle.js` 的 `createSubtitleEngine().testExternalAsr`，支持 `--url`/`--model`/`--api-key-env`（默认 `TV_ASR_API_KEY`）/`--timeout-ms`/`--source-language`/`--json`；仅输出脱敏 endpoint、模型、鉴权是否配置、耗时、HTTP 状态、响应字节、空转写提示与错误分类/建议，不输出 API Key、原始 URL 或响应正文；`tests/v1140-features.test.js` 以本地 HTTP mock 覆盖 200/401/缺 URL 并断言密钥不泄露；当前无真实局域网 ASR 端点，真实验收待提供。
- 多线路质量评分与优选：新增 `renderer/source-quality.js`（UMD `TVSourceQuality`，211 行/8,391B：延迟惩罚 ≤300ms 0、≤700ms 6、≤1500ms 14、≤3000ms 24、≤6000ms 34、>6000ms 55；重定向每次 5 上限 15；0–100 分最低 30；等级 excellent≥85/good≥70/fair≥50/slow；403/451/regionRestricted 地区受限；错误固定分类不含 URL/响应体；`rankStation` 最多 8 线路平分保序；`formatQualityBadge`；`storeQualityRecord` 最多 200 条摘要）；新增 `renderer/row-actions.js`（UMD `TVRowActions`，313 行/12,664B：右键菜单复制脱敏地址 + 测速并选择最佳线路，并发测速「测速中… n/total」，完成后自动 `playBest` 并 1.8s 关闭，全失败保留当前线路不播放，单线路隐藏测速，关闭菜单取消失败切换但保留缓存）；`renderer/playback-controller.js` 新增导出 `normalizeSourceOrder(order,count,preferredIndex)` 并让 `decidePlaybackFailure`/`startPlayback`/`proxy-retry`/`failover` 从优选线路起遍历全部线路不重复；`renderer/app.js` 新增 `S.sourceQuality` 会话缓存、列表行「最佳线路 N · Xms」、`playStation` options 透传与调试 API `sourceQuality()`/`speedTestStation(station)`；`index.html` 加载两个新模块并新增 `#rowSpeedTestBtn`，`styles.css` 与 `view-helpers.js` 同步。
- Radio Browser 契约守卫：新增 `server/radio-api.js`（`WORLD_PATH`/`RANDOM_PATH`/`countryStationsPath`/`searchPaths`，布尔固定小写 `true`，标签搜索保持 `/json/stations/search?tag=...&limit=80`）；`server/core.js` 改为调用该模块。
- 拆分与配置：`renderer/app.js` 从 3,469 行/143,780B 降至 3,421 行/141,564B；`package.json` 1.14.0、新增 `asr:check`、`build.files` 增加 `server/radio-api.js`、`lint:syntax` 纳入新模块/工具；`tools/verify-package.js` 与 `tools/electron-smoke.js` 同步；`tests/v1130-features.test.js` 版本断言更新；新增 `tests/v1140-features.test.js` 10 条。
- 验证：Windows `lint:syntax` 通过、`npm test` 170 pass / 0 fail / 0 skipped、`npm audit --omit=dev` 0 漏洞；`npm run dist` 成功；源码与 Windows 打包版 smoke 均 `ok:true`、`failures:[]`、`exceptions:[]`；`verify-package.js` 通过（1.14.0、697 files、2,308,336 bytes、无模型）；UI 探针 `probe-1.14.0-ui.js` `ok:true`、`exceptions:[]`（右键菜单、测速按钮、Escape 关闭与重开、复制变「已复制脱敏地址」、单线路隐藏测速、评分 100、`bestIndex=1/okCount=1/rankedIndexes=[1,0]`；截图目视正常；修复探针重查 row 与 `result.context.imported` 汇总两处脚本问题）；Linux Docker `node:22-slim`（`/tmp/tv140-build/proj-1.14.0`）`lint:syntax` 通过、`npm test` 169 pass / 0 fail / 1 skipped（共 170），AppImage 与 macOS 两 zip 构建成功；三份 asar `verify-package.js` 均 `ok:true`（1.14.0、698 files、2,307,768 bytes、无模型），详细核验 826 entries、`Info.plist=1.14.0`、含 `source-quality.js`/`row-actions.js`/`server/radio-api.js`、`hasSmokeProbe:false`、`modelEntries:0`；macOS 两 zip `unzip -tq` 无错误；四平台本地 SHA-256 与远端一致。
- 产物：`release-1.14.0/` 四平台包（Windows 427,763,747B `04512235…B6F25E301`；Linux 145,416,913B `1321BC95…645593B9`；macOS x64 139,945,352B `2C3C4AE9…A3CAF6043`；macOS arm64 135,794,516B `0AF27A70…93D5F7C`），旧 `release-1.2.0`–`release-1.13.0` 全部保留。
- 发布：源码提交 `e1b5052a1e09f1cf2dba1edd6753f689eb379ab5` 已推送 GitHub `main`，tag `v1.14.0` 指向该提交；GitHub Release `v1.14.0` 已发布（release id `506015397`，发布时间 `2027-01-01T01:32:58Z`），四平台资产均 `state=uploaded` 且 API digest 与本地一致：Windows asset id `981192177`、Linux `981192238`、macOS x64 `981194712`、macOS arm64 `981197783`；GitHub Actions CI run `53069739909`（head `e1b5052`）7/7 jobs success；旧 Release 与旧产物全部保留。
- 构建环境与保留：复用 50 主机既有 `node:22-slim` 镜像；本轮未删除旧构建目录/旧镜像（`/tmp/tv120-build`、`/tmp/tv130-build` 等保留待确认），未执行全局 prune；`verify-1.3.2-layout.png` 保留未提交。
- 局限与 TODO：真实局域网 ASR 端点验收未执行；Linux/macOS 按需字幕模型下载/删除与真机采集验收、包体积（仍附带字幕模型 / sharp libvips）裁剪、流式翻译“草稿自修订”PoC、2×2 多画面、profiles/EPG 时间线/回看、签名与公证、CI 自动测试覆盖增强未做；`renderer/app.js` 继续拆分（当前 3,421 行）。

## 1.15.0（2027-01-01）mili-tts 精修音色 + 内置/本地部署开关 + TTS 配置去门控（已发布）
- 背景：用户确认采用 mili-tts 官方三款精修音色（`suqing`/`linxi`/`luchuan`），要求 TV Atlas 同时支持「应用内置离线合成」与「本地部署 HTTP 服务」并做成开关；无自建 Docker 服务的用户也可使用内置模式；随后反馈「配置不应该限制是否开启字幕」，要求语音播报配置不被实时字幕/翻译状态门控。
- 内置运行时：`mili-tts/` 打包官方 v0.3.1 SIMD WASM 资产（`simd-*.wasm` 4,626,604B、glue 23,727B、`trunk-*.gguf` 5,067,648B、`yomi-*.gguf` 1,969,088B、3 个 `.film.gguf` 各 128,992B，共约 12.09 MB），附 `LICENSE`/`NOTICE`；`mili-tts-worker.js` 在 worker_threads 中懒加载运行时，按句合成、句间 120ms 静音，输出 24kHz 单声道 16-bit PCM WAV，限制 2000 字符/180 秒/语速 0.5–1.5，以 ArrayBuffer transfer 返回；`mili-tts-runtime.js` 管理 worker 生命周期、按需加载/预热 FiLM、30s 超时终止与退出清理，并解析打包路径 `resources/app.asar.unpacked/...`。
- 本地部署客户端：`synthesizeMiliLocal` 调用 `POST {server}/v1/audio/speech`，支持 `http(s)://host:port`、`.../v1`、`.../v1/audio/speech`，请求 `{model:'mili-tts', input, voice, speed, response_format:'wav'}`，支持可选 Bearer；超时默认 20s、最大 8MB，解析 WAV 时长，非 2xx 转含状态码与摘要的错误且不泄露密钥。
- 配置与 UI：`mili-tts-shared.js` 提供音色列表/默认 `suqing`、默认地址 `http://192.168.0.50:8765`、`normalizeTtsProvider`（`edge/system/mili`）、`normalizeMiliMode`（`builtin/local` 默认 `builtin`）、`normalizeMiliServerUrl`（仅 http/https、去尾斜杠、拒绝 userinfo/非法协议）、`resolveMiliVoice`、`miliSpeedForRate`；`subtitle.js` 默认值/清洗新增 `ttsMiliMode/ttsMiliServerUrl/ttsMiliApiKey` 并在 mili provider 下规范化 `ttsVoice`；`tts-engine.js` 按 provider 分流并记录缓存 MIME；`main.js`/`preload.js` 接入 `MiliTtsRuntime`、`tts:voices` provider 参数、`tts:synthesize`/`tts:test` 透传配置与返回 provider；`renderer/index.html` 新增 `mili` 选项、复选框 `subtitleTtsMiliLocal`、内置说明与本地地址/Key 字段，`styles.css`/`app.js`/`tts-player.js`/`subtitle-settings.js` 同步显示切换、音色刷新、试听与播报。
- 配置去门控：`subtitle.js` 的 `ttsEnabled` 不再乘 `translateEnabled`；`renderer/subtitle-settings.js` 的 `updateTtsFields`/`fillSubtitleModal`/`saveSubtitleSettings` 与 `renderer/app.js` 的 `updateSubtitleUI` 去掉实时字幕/翻译门控，复选框常可用并按保存值回填，移除 `forceDisableSubtitleTts`；运行时 `syncTtsConfig` 与 PiP 播报按钮仍由 `subtitleTtsGateOpen()`（字幕运行中 + 翻译开启）门控，停止字幕/关闭翻译只停播不清除已保存偏好；提示文案改为「语音播报配置可随时保存；实际播报需在运行中开启「字幕」和「翻译」后自动生效。」
- 验证：`package.json` 1.15.0；`lint:syntax` 通过；Windows `npm test` **176 pass / 0 fail / 0 skipped**（`tests/v1150-mili-tts.test.js` 6 条含未开翻译预配置保留断言；v170/v171 断言更新为运行时门控）；Linux Docker `lint:syntax` 通过、`npm test` **175 pass / 0 fail / 1 skipped**（共 176）；`npm run dist` 构建成功；`tools/verify-package.js` 通过（Windows 1.15.0、711 files、2,333,337 bytes、无模型；Linux/macOS 三份 712 files、2,332,769 bytes、无模型、mili-tts 资产完整）；源码与打包版 `tools/electron-smoke.js` 均 `ok:true`、`failures:[]`、`exceptions:[]`、`ttsE2e:{builtinOk:true, localOk:true}`、去门控断言 `ttsInitiallyDisabled:false`/`ttsFieldsVisible:true`；macOS 两 zip `unzip -tq` 无错误、`Info.plist=1.15.0`；`npm audit --omit=dev` 0 漏洞。
- 产物：`release-1.15.0/` 四平台包（Windows 438,658,357B `2279958E296935F3D5E3DDF81AD742A28936B3AEFF2683567422B6FA9ADFEC86`；Linux 156,332,272B `7F7D21CAE6FD2649C43F5E8025CD73725700270DC39B5EB39288AC6619619914`；macOS x64 150,791,215B `6253F849A70A0B8D64F2B0DF6BAA9F2548AA6F47499A4090530A0AD8EB18D857`；macOS arm64 146,640,379B `115CD53A5D078131673B5333FAAEFAF25B2F827C537B8C6AB542BB68767EFEC9`）；旧 `release-1.2.0`–`release-1.14.0` 与旧 exe 全部保留。
- 部署：50 共享 mili-tts Docker 服务（`http://192.168.0.50:8765`，`/vol1/1000/docker-compose/mili-tts`，healthy）与 13 OpenMAIC router `MiniMax → mili-tts → Edge TTS` 已部署验证，TV 默认本地地址为 `http://192.168.0.50:8765`。
- 发布：源码提交 `e59d592e36a4b2e2edef704770cda48eee2d0489` 已推送 GitHub `main`，tag `v1.15.0` 指向该提交；GitHub Release `v1.15.0` 已发布（release id `506170661`，发布时间 `2027-01-01T05:45:48Z`，<https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.15.0>）；四平台资产均 `state=uploaded` 且 API digest 与本地一致：Windows `982082575`、Linux `982090450`、macOS x64 `982092822`、macOS arm64 `982095022`；GitHub Actions CI run `53096329131`（head `e59d592`）7/7 jobs success；旧 Release 与旧产物全部保留。
- 未做/限制：天气 App 内置 mili 未开始；50 mili-tts 当前未启用 Bearer（内网开放）；`renderer/app.js` 3,429 行/142,167B；Linux/macOS 包仍含字幕模型导致体积偏大、外置 ASR 真实端点验收与 CI 自动测试增强未做；`verify-1.3.2-layout.png` 保留未提交；旧构建目录 `/tmp/tv150-build` 与 `/tmp/tv150-build-r2` 保留未删。