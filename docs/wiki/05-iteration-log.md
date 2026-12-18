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
| 1.2.2 | 2026-12-18 | 本机 LM Studio + `hy-mt2-1.8b` 翻译调度/延迟/稳定性优化 | 部分翻译门控（≥2 英文词 / ≥3 CJK 单位）、已出内容后 abort 旧流并发最新前缀、句末复用、事件去重、噪声 discard、`enable_thinking:false` | 单测 13/13；真实 hy-mt2 英/日 e2e；1000ms 注入卡顿 supersede；音乐集成 7 项回归；便携探针 | Windows 本地测试包（`release-1.2.2/`）；源码已推送 GitHub `main`，未发 Release；见 [releases/v1.2.2.md](releases/v1.2.2.md) |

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
- 后续可评估：Hy-MT2-7B 或只翻译完整分句（质量优先，增加 0.5–0.8s 延迟）；流式 ASR 稳定前缀滞后时的尾部复用策略；首次请求卡顿的降级提示。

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