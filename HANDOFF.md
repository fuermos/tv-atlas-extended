# HANDOFF — TV Atlas Extended 维护交接

最后更新：2026-12-25（1.5.0 四平台发布：Windows/Linux/macOS 包均已构建并发布 GitHub Release v1.5.0）

### 当前版本：1.5.0
- 功能：台标/电台图标改走主进程代理缓存（`artwork-proxy.js`，`/artwork` 路由，SSRF/公网 DNS 固定/3 跳重定向/8s 超时/1MiB/1024px/仅 PNG·JPEG·GIF·WebP，7 天磁盘缓存，CSP 收紧）；Linux/macOS 包移除无用字幕模型瘦身约 2/3；外置 ASR 设置新增「测试外置 ASR 连接」按钮；吸收上游 TV Atlas v1.1.0 与 Radio Atlas 近期改动（放大国界清晰度、播放失败原因、目录 TLS 重试、空 `url_resolved` 回退原 URL、无障碍/焦点/减少动画）；`core.js` 版本动态读取；修复 1.4.1 遗留的无效 `package-lock.json`。
- 产物：`release-1.5.0/` 下四平台包：
  - `TV-Atlas-1.5.0-win-x64.exe` 427,085,990 bytes，SHA-256 `40F4F4D2B090908EEE18D08CE4641B7C6EEBCE70DDDF9AB752591004CCEE3F8A`
  - `TV-Atlas-1.5.0-linux-x64.AppImage` 128,368,685 bytes，SHA-256 `39D85426385E2D46F8DFF54B95E1EC08B2F2E3DDB2BF8CF79071E62875102A1E`（较 1.4.1 的 375 MB 大幅瘦身）
  - `TV-Atlas-1.5.0-mac-x64.zip` 123,649,128 bytes，SHA-256 `7A5FA36616EE2FA281BEF6FDC68183E26240CDC571E64947FE8B53D713FC275C`
  - `TV-Atlas-1.5.0-mac-arm64.zip` 119,498,292 bytes，SHA-256 `6A422A74F5F028ACEF44218365FD04ABC11A42CCD7CB39174D4A5F3D7062B1EA`
- 发布：GitHub Release `v1.5.0` 已发布（release id `496753632`，tag 指向提交 `8e741fc141ca26053f3720508f17ba90dc308192`）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows asset id `937524290`、Linux `937533164`、macOS x64 `937535221`、macOS arm64 `937537494`；临时 deploy key 已删除并确认 `DEPLOY_KEYS_REMAIN=0`；旧 release 与本地旧产物全部保留。发布页：<https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.5.0>
- 验证：Node 单测 86 pass / 0 fail（含新增 `tests/artwork-proxy.test.js` 5 条）；Windows 源码与 `win-unpacked` 探针通过（代理台标 200/26259 bytes、Image 288×288、SSRF 403、ASR 测试按钮存在）；Linux AppImage headless 探针 version=1.5.0、radioCount=500、代理台标 288×288、SSRF 403、无模型目录；macOS 两 zip `unzip -tq` 无错、架构 x86_64/arm64、Info.plist=1.5.0、asar 含 artwork-proxy 与 subtitle:test-asr。
- 未做：Linux/macOS 启用实时字幕（需 WebAudio 采集架构）；自定义 M3U/EPG、睡眠定时；安装包代码签名；`vendor-src/` 测试遗留未清理（按数据安全约定未擅自删除）。
