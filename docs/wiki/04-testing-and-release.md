# 04 · 测试与发布

## 1. 单元/集成测试桩

仓库不包含大模型与个人凭据；本地可用 Node 编写临时测试桩（不提交，或按需加入 `tools/`）验证 `subtitle.js`：

1. **本地模拟 OpenAI SSE 服务**
   - `POST /v1/chat/completions` 返回 `Content-Type: text/event-stream`；
   - 每 50–60ms 写入一条 `data: {"choices":[{"delta":{"content":"..."}}]}`，最后写 `data: [DONE]`；
   - 验证请求体 `stream: true`、`model`、`temperature: 0` 与消息上下文。
2. **真实音频输入**
   - 使用模型目录中 `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/test_wavs_zh.wav`、`test_wavs_en.wav`（16 kHz 单声道 16-bit）。
   - 按 100ms 实时切片调用 `engine.pushAudio(piece.buffer)`，模拟渲染层回环采集节奏。
3. **观察事件**
   - `sendToRenderer` 记录 `subtitle-original`、`subtitle-translation`、`subtitle-result` 的时间戳与内容；
   - 检查部分原文是否在 1–2 秒内出现、稳定前缀是否增长、流式译文是否多次更新、最终结果是否覆盖、中文是否零翻译请求、请求是否 `stream:true`。
4. **双引擎测试**
   - 分别以 `engine: 'auto'`、`engine: 'accurate'` 启动，确认 `sensevoice` 与 `whisper` 子进程同时 ready，互不冲突。

### 1.2.0 开发测试结果（Node 22 + Windows 10 x64，4 线程 CPU）

| 用例 | 结果 |
| --- | --- |
| 中文 5.59s wav（auto） | 首个部分原文约 1.25s 出现；约 2.1s 得到正确短语，约 3.5s 稳定前缀流式上屏；中文直通，翻译 HTTP 请求数 = 0；拆为 2 句，最终结果在句末后约 0.6s 内返回 |
| 英文 7.15s wav（auto） | 首个部分原文约 1.7s 出现；稳定前缀增长后触发流式翻译，SSE 增量事件逐 token 到达；最终结果 `The tribal chieftain called for the boy ... gold.`（最终解码修正了部分解码的误识别） |
| 英文 7.15s wav（accurate / Whisper） | 两引擎就绪；Whisper 整句转写 + 流式翻译成功；整句耗时长于 SenseVoice（符合准确档定位） |
| 双引擎并发加载 | 改为独立子进程后均 ready，无 `The operating system cannot run %1` 冲突 |

### 1.2.1 纯音乐识别测试结果（2026-12-18）

- 单元测试：`node --test tests/music-classification.test.js`，5/5 通过。
- 真实模型集成（SenseVoice + Whisper + 模拟翻译 HTTP 服务）：
  - 合成纯音乐 3.4s：2 次部分命中后出“音乐”预览；最终 `music=true`、原文/译文=`音乐`、翻译请求 0。
  - SoundHelix 真实器乐 12s 切片探测：3 个 3.4s 片段均为 `event=<|BGM|>` + `The.`，均判定为音乐。
  - 中文/英文 `test_wavs` 3.4s：非音乐；中文直通 0 翻译请求，英文正常触发 1 次 mock 翻译。
  - 中文语音 + 25% 背景音乐：非音乐，仍正确识别 `开饭时间早上9点。`。
  - Whisper 准确档纯音乐：`music=true`、原文/译文=`音乐`、翻译请求 0；Whisper 英文语音仍触发翻译。
- 打包验证：`release-1.2.1/win-unpacked` 与便携 exe `TV-Atlas-1.2.1-win-x64.exe` 干净配置探针均 exit=0，`version=1.2.1`，双引擎 ready，默认配置干净；证据在 `release-1.2.1/verify/`。

### 1.2.2 翻译调度测试结果（2026-12-18）

- 单元测试：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js`，**13/13 通过**（音乐分类 5 条 + 翻译调度 8 条：预览/增量门控、规范化复用、请求体、清洗）。
- 真实 SenseVoice + 本机 LM Studio `hy-mt2-1.8b` 端到端（7.15s `test_wavs_en.wav`，100ms 切片，本地 HTTP 代理记录请求）：
  - 翻译请求 **7 次**（1.2.1 同一测试桩约 10 次）；首内容 25–46ms、总耗时 37–125ms；所有请求 `chat_template_kwargs:{enable_thinking:false}` 生效且 `reasoningChars=0`；最终译文 `部落首领召唤了那个男孩。` / `并给了他50枚金币。`。
  - 注入 1000ms 流式卡顿（匹配 `And presented` 首个 content 分片后暂停代理 1000ms）：稳定前缀增长至 `And presented him with`（+2 词）后日志 `translate partial supersede oldChars=13 newChars=22`；新请求在旧请求未结束（总耗时 1050ms）前发起并返回 `然后把他交给了`，旧译文未覆盖。
  - 日文 `test_wavs_ja.wav`：翻译请求 **5 次**；短碎片未触发；最终结果正常；尾段噪声句产生 `subtitle-result {id, discard:true, final:false}`。
- 音乐/语音回归（沿用 1.2.1 集成桩，SenseVoice + Whisper + mock 翻译 HTTP）：7 项检查全部 PASS（纯音乐 0 翻译请求、中文直通 0 请求、带 BGM 人声正常、Whisper 纯音乐/英文正常）。
- 打包验证：便携 exe `TV-Atlas-1.2.2-win-x64.exe` 干净 profile 探针 exit=0；`version=1.2.2`；SenseVoice 与 Whisper 均 ready；默认配置干净；证据 `release-1.2.2/verify/win-1.2.2-portable-probe.{png,log}`。
- 备注：真实英/日短句中 `translate final reused partial` 未命中（LocalAgreement 稳定前缀通常停在句尾前 1–3 词），该分支由单测 `canReusePartialTranslation` 覆盖；1.2.2 的实测主要收益为减少半句请求/闪动、卡顿不阻塞新前缀与噪声行清理。

### 1.2.3 完整分句 / 提前收句 / 缓存测试结果（2026-12-18）

- 单元测试：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js`，**18/18 通过**（音乐分类 5 条 + 翻译调度 13 条；1.2.3 新增 5 条：分句提取、分句预览门控（terminal-only 末尾句号拒绝、逗号分句、长句兜底）、句末标点判定、提前收句门槛、LRU 缓存与 key）。
- 真实 SenseVoice + 本机 LM Studio `hy-mt2-1.8b` e2e（与 1.2.2 同一 100ms 切片测试桩，单独顺序运行）：
  - 英文 7.15s `test_wavs_en.wav`：翻译请求 **2 次**（1.2.2 同一测试桩 7 次），仅最终整句请求；无半句错译（1.2.2 曾在 `called for` 处译成“部落首领呼吁”），最终译文 `部落首领召唤了那个男孩。` / `并给了他50枚金币。`；第二个最终结果日志 `sense early finalize chars=41 silence=256ms total=2848ms`；两个最终结果到达时间约 `+4385ms` / `+7649ms`（1.2.2 基线 `+4334ms` / `+7727ms`，存在 LM Studio 抖动，第二句约提前 78ms）。
  - 日文 7.20s `test_wavs_ja.wav`：翻译请求 **3 次**（1.2.2 为 5 次）；日志 `sense early finalize chars=11 silence=224ms total=1920ms`；最终结果正常（`うちの中学は弁当制で。`→`我们中学实行便当制。`，`買う？`→`买吗？`）。
  - 缓存两轮 e2e（同一 `createSubtitleEngine` 会话把英文 wav 实时播两遍）：第一遍 2 次请求；第二遍仅 1 次请求，第一句文本与第一遍完全一致命中 `translate final cache hit chars=40`（立即返回、0 请求），第二句因 ASR 识别差异（`gold` 被识别为 `code`）未命中并正常请求；日志确认 `cache hit` 路径生效。
- 音乐/语音集成回归（沿用 1.2.1 测试桩，SenseVoice + Whisper + mock 翻译 HTTP）：7 项检查全部 PASS（纯音乐 0 翻译请求 + 预览、中文直通 0 请求、英文 1 请求、中文+25% 音乐非音乐、Whisper 纯音乐 0 请求、Whisper 英文 1 请求）；脚本只喂前 3.4s 音频时返回 `开饭时间早上9点。` 属预期截断，不是回归。
- 打包验证：便携 exe `TV-Atlas-1.2.3-win-x64.exe` 干净 profile 探针 exit=0；`version=1.2.3`；`available=true`、`ready=true`、`engine=sensevoice`；SenseVoice 与 Whisper 均 ready；默认配置干净；证据 `release-1.2.3/verify/win-1.2.3-portable-probe.{png,log}`。

### 1.2.4 持久化 KV 翻译缓存测试结果（2026-12-18）

- 单元测试：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js`，**29/29 通过**（原 18 条全部回归 + 新增 11 条缓存 store 测试：v2 key 维度、SQLite 跨重开持久化与 `source_norm` 碰撞保护、manager 模拟进程重启命中、memory 后端不落盘、sqlite 不可用回退内存并报告 effective、TTL/maxEntries LRU/maxBytes 裁剪、损坏 db + `-wal`/`-shm` 改名保留并恢复、clear 清空与统计重置、Redis fake 命中/清空、Redis 连接失败回退 SQLite、ioredis 可加载）。
- Electron 45.8.0（内置 Node 24.24.0 / SQLite 3.54.1）运行时验证：`ELECTRON_RUN_AS_NODE=1` 加载 `translation-cache-store.js`，写入→关闭→重开命中 `layer=sqlite`；`ioredis` 可加载。
- 真实 `ioredis` 失败回退（Electron Node，`redis://127.0.0.1:6399/0` 无服务）：首次 `lookup` 127ms 内返回 miss 并标记 Redis 不可用；`store` 返回 true 且 SQLite 落盘 1 条；`stats.redis.connected=false`；`clear` 移除 1 条，统计文件（主库+WAL+SHM）由 69,856 bytes 收缩至 49,152 bytes。
- 真实 SenseVoice + 本机 LM Studio `hy-mt2-1.8b` e2e（`%TEMP%\tv-translate-bench\e2e-cache-124.js`，英文 `test_wavs_en.wav` 7.15s）：
  - 引擎实例 1（首轮）：翻译请求 **2 次**；最终译文 `部落首领召唤了那个男孩。` / `并给了他50枚金币。`；`stats`: `writes=2, misses=2, sqlite.entries=2`。
  - 关闭引擎 1、在同一 `dataDir` 新建引擎实例 2（模拟应用重启）重播同一 wav：**翻译请求 0 次**；两句均从 `sqlite` 命中并输出相同译文；`stats`: `hits.sqlite=2, misses=0, writes=0`；日志 `translate final cache hit chars=40 layer=sqlite` / `chars=41 layer=sqlite`。
  - `clearTranslationCache()` 返回 `{sqliteRemoved:2, redisRemoved:0}`，清空后 `sqlite.entries=0`、`memoryEntries=0`、统计归零。
- 打包验证：`npx electron-builder --win portable --x64 --config.directories.output=release-1.2.4`；便携 exe 干净 profile 探针 exit=0；`version=1.2.4`；`available=true`、`ready=true`、SenseVoice/Whisper 均 ready；默认 `cacheBackend=sqlite`、`redisUrl=""`；字幕弹窗新增控件存在且渲染正常（缓存模式 3 选项、Redis 输入、状态文本、清空按钮），状态文本 `SQLite 本地持久化 · 内存 0 条 · 磁盘 0 条...`；第二次探针调用 `subtitleClearCache()` 与点击清空按钮均成功返回并显示“已清空翻译缓存”；证据 `release-1.2.4/verify/win-1.2.4-portable-probe.{png,png.log}`。

### 1.2.5 尽早草稿预览 / 句末投机翻译测试结果（2026-12-18）

- 单元测试：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js`，**33/33 通过**（原 29 条全部回归 + 新增 4 条：early/clause 预览门控与 `isUsefulEarlyDraftSource`（韩/日可用、英文不早草稿、闭合分句非 draft、日语末尾标点可 draft）、投机复用 `canReuseSpeculativeTranslation` 匹配、`previewMode` 默认/sanitize/旧配置回退、`REALTIME_VAD` 参数 3400/280/280；提前收句门槛测试改为 256ms：224 false / 256 true）。
- 音乐/语音集成回归（`%TEMP%\tv-music-probe\integration.js`，SenseVoice + Whisper + mock 翻译）：7/7 PASS（纯音乐 0 翻译、中文直通、带 BGM 人声正常、Whisper 正常）。
- 真实 SenseVoice + 本机 LM Studio `hy-mt2-1.8b` e2e（`%TEMP%\tv-translate-bench\e2e-125.js`，100ms 切片送 PCM，本地 HTTP 代理记录请求与事件；与 1.2.4 同测试桩基线对比）：
  - 日文 `test_wavs_ja.wav`（7.2s）：首条译文 **1690ms**（1.2.4 基线 4485ms，**-2795ms / -62%**）；最终结果 **4383 / 7054ms**（基线 4628 / 7205ms）；请求 4 次 = 2 个 draft（`うちの中学`→“我们中学”、`五十円の`→“五十日元。”）+ 2 个 speculative 全部复用（`translate final speculative reused`）；最终译文 `我们中学实行便当制度，如果无法携带便当的话。` / `购买售价50日元的学校出售的面包。`，与基线语义一致。
  - 韩语 `ko_live.wav`（Edge-TTS 生成 7.8s 连续新闻语音，`ko-KR-SunHiNeural` +8%）：首条译文 **1374ms**（基线 4000ms，**-2626ms / -66%**）；最终结果 **4071 / 7787 / 7834ms**（基线 4105 / 7847 / 7898ms）；请求 6 次 = 2 个 draft（“你好啊。”、“这次的消息是。”）+ 2 个 speculative（最终 ASR 文本多出 `겹습니다` / `함께 살펴 보시` 致取消未复用）+ 2 个最终译文；最终译文与基线相同：`大家好，今天我给大家带来一些新的消息。` / `这次的消息内容真的非常令人惊讶，让我们一起看看吧。` + 极小噪声行 `去交。`。
  - `clause` 模式回归（日文 `previewMode=clause`）：请求 2 次、无 draft、最终 4399 / 7093ms，与 1.2.4 行为一致。
  - 英文回归（CJK-only 早期草稿门控后）：不再出现英文早草稿，最终译文 `部落首领召唤了那个男孩。` / `并给了他50枚金币。`；仅 speculative 因 `lastHypothesis` 与 final 不一致产生 2 次额外并行请求，最终时间 4296 / 7729ms，结果正常。
  - A/B 否决记录：`maxUtteranceMs` 3400→2800 会把日文长句截断并丢失“50円の学校販売の”上下文，译文变差且请求数升到 11，未采用；最终保留 3400ms，将提前收句静音门槛 224→256ms 避免异步负载下误切日文短句、恢复基线分段质量。
- 打包验证：`npx electron-builder --win portable --x64 --config.directories.output=release-1.2.5`；便携 exe 干净 profile 探针 exit=0；`version=1.2.5`；`available=true`、`ready=true`、SenseVoice/Whisper 均 ready；默认 `previewMode=early`、`cacheBackend=sqlite`；`#subtitlePreviewMode` 存在，选项 `["early","clause"]`，默认选中 `early`，弹窗渲染正常；证据 `release-1.2.5/verify/win-1.2.5-portable-probe.{png,png.log}`。

## 2. Electron 启动探针

1.1.3 已有的调试环境变量在 1.2.0 继续可用：

| 环境变量 | 作用 |
| --- | --- |
| `TV_ATLAS_DEBUG=1` | 启用调试接口/日志 |
| `TV_ATLAS_SCREENSHOT=<path>` | 启动后截图 |
| `TV_ATLAS_EXEC=<js>` | 在渲染进程执行脚本（可用 `window.tvAtlas.subtitleState()` 检查状态/配置） |
| `TV_ATLAS_EXEC_WAIT=<ms>` | 执行前等待 |
| `TV_ATLAS_QUIT_AFTER_SHOT=1` | 截图/执行后退出 |

检查项：
- 字幕状态为 `model: "SenseVoice int8 · 实时低延迟"` 且 `ready: true`；
- 引擎状态 `engines.sensevoice.ready` 与 `engines.whisper.ready` 均为 true；
- 默认配置无个人 API Key/内网地址；
- 1.2.4 起探针额外检查 `subtitleCacheStats()` / `subtitleClearCache()` IPC 可调用，默认 `cacheBackend=sqlite`、`redisUrl=""`，字幕设置弹窗包含 `subtitleCacheBackend` / `subtitleRedisUrl` / `subtitleCacheState` / `subtitleCacheClearBtn`；
- 1.2.5 起探针额外检查默认 `previewMode=early`，`#subtitlePreviewMode` 存在且选项为 `early` / `clause`；
- 1.2.8 起探针额外检查 `subtitleState().smartTurn.ready===true`（模型 `smart-turn-v3.2-int8.onnx`）、`cacheStats` 含 `sqlite.cumulativeHits/hitRows` 与 `smartTurn`、设置弹窗缓存状态文本包含“磁盘累计命中”与“语义断句 Smart Turn 已就绪”。
- 单文件便携 exe 与 `win-unpacked` 均能 fork 子进程加载两个模型；`onnxruntime-node` 主进程加载 Smart Turn，若测试脚本在父进程也用 `sherpa-onnx-node` 读 wav，必须先 `require('onnxruntime-node')` 再 require sherpa。

### 1.2.6 短语包 / 术语表测试结果（2026-12-18）

- 单元测试：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js tests/translation-dictionary.test.js` → **46/46 PASS**。
  - `tests/translation-dictionary.test.js`（12 条）：归一化、编辑距离/相似度、内置包加载与命中、ASR 语言判错仍唯一命中、跨语言歧义跳过、重复音折叠命中、短句近似命中、长句禁用近似、用户包覆盖内置、`dictionaryEnabled:false` 全关闭、术语占位符保护与还原（含大小写/空格变体）、非法行计数与命中统计。
  - `tests/translation-scheduling.test.js`：`DEFAULT_SUBTITLE_CONFIG.dictionaryEnabled === true`、可显式关闭、旧配置缺省为 true。
- 短语包校验：`node tools/build-dictionary-pack.js --check dictionary/phrases.jsonl` → `entries=155 duplicates=0 invalid=0`，`by language {ja:61, ko:51, en:43}`。
- 真实 SenseVoice + LM Studio `hy-mt2-1.8b` e2e（`%TEMP%\tv-translate-bench\e2e-125.js`，100ms 切片，代理记录请求）：
  - 日文 `dict_ja.wav`（Edge-TTS ja-JP-NanamiNeural，“こんにちは。ありがとうございました。ご視聴ありがとうございました。”）：`requests=0`，三句均 `translate final dictionary hit layer=exact`，最终结果 1340 / 3767 / 6978ms，译文 你好 / 谢谢大家 / 感谢收看。
  - 韩语 `dict_ko.wav`（Edge-TTS ko-KR-SunHiNeural）：首条译文 1273ms（`translate partial dictionary hit mode=draft layer=exact matched="안녕하세요"`），最终 1500 / 3436 / 6878ms，`requests=1`（一个被最终结果取代的前缀请求）；第三句 ASR 输出 `시청해 해주 셔서 감사 합니다.` 经重复音折叠命中 `시청해 주셔서 감사합니다` → 感谢收看。
  - 波动：另一轮韩语 ASR 把第三句截短为 `시청해 해주 감사.`，与包内文本差异过大未命中，走 LLM（2 次请求，译文“观看并感谢您。”），说明精确命中率受 ASR 稳定性限制。
- 打包与探针：`release-1.2.6/TV-Atlas-1.2.6-win-x64.exe`（418,788,471 bytes，SHA-256 `0AC03649E23A2BCC4CFD369C7D06A6437EF26CEA397D2AA5464E2752DC2D77E9`）与 `release-1.2.6/win-unpacked/TV Atlas.exe` 均干净 profile 探针 exit=0：`version=1.2.6`、SenseVoice + Whisper 双引擎 ready、`previewMode=early`、`cacheBackend=sqlite`、`dictionaryEnabled=true`、`cacheStats.dictionary = {phrases:155, glossary:0, fuzzyCandidates:154, lastError:""}`、弹窗复选框默认勾选、标签文本正确；证据 `release-1.2.6/verify/win-1.2.6-portable-probe.png(.log)` 与 `win-1.2.6-unpacked-probe.png(.log)`。
- 探针注意：portable exe 首次解压耗时较长，截图/日志在进程退出后才落盘；`Select-Object -First N` 会提前终止管道导致 e2e 日志被截断，记录日志请直接重定向到文件。
### 1.2.7 短语包扩充测试结果（2026-12-18）

- 单元测试：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js tests/translation-dictionary.test.js` → **47/47 PASS**（新增 1 条“扩充包抽样”：6 条新增 ja/ko/en 条目精确命中 + 长句 1 字差异 `最後までご覧いただきありがとございました` 经 `layer=fuzzy` score≈0.952 命中“感谢您看到最后”）。
- 短语包校验：`node tools/build-dictionary-pack.js --check dictionary/phrases.jsonl` → `entries=825 duplicates=0 invalid=0`，`by language {ja:327, ko:244, en:254}`；运行时 `stats` 为 `phrases=825, fuzzy=824, glossary=0, invalid=0`。
- 真实 SenseVoice + LM Studio `hy-mt2-1.8b` e2e（`%TEMP%\tv-translate-bench\e2e-125.js`，新生成 `pack_ja.wav` / `pack_ko.wav` / `pack_en.wav`，全部取自 1.2.7 新增条目；摘要存 `release-1.2.7/verify/e2e-127-summary.txt`）：
  - 日文 `pack_ja.wav`（“みなさんこんにちは。それでは始めましょう。今日はここまでです。”）：最终三句全部 `translate final dictionary hit layer=exact`（大家好 / 那么开始吧 / 今天就到这里），最终结果 2003 / 4618 / 6952ms；`requests=3` 均为 early 草稿预览对不稳定 ASR 前缀的调用，最终句未调用模型。
  - 韩文 `pack_ko.wav`（“수고하셨습니다. 오늘은 여기까지입니다. 다음 시간에 만나요.”）：最终三句全部 `dictionary hit layer=exact`（辛苦了 / 今天就到这里 / 下期见；第三句 ASR 输出带问号仍命中），最终结果 1696 / 4492 / 6967ms；`requests=2` 均为草稿预览。
  - 英文 `pack_en.wav`（4 句：“Hello everyone. Welcome back to the show. Thanks for joining us. See you in the next video.”）：最终四句全部精确命中，**`requests=0`**，最终结果 1599 / 3984 / 6153 / 8644ms。
- 打包与探针：`release-1.2.7/TV-Atlas-1.2.7-win-x64.exe`（418,796,562 bytes，SHA-256 `149F6B70F05C8DA0FDA9623A44E20706780B2B9D87E4A6F2AA5F1BF6C7FD72F7`）干净 profile 探针 exit=0：`version=1.2.7`、SenseVoice + Whisper 双引擎 ready、`previewMode=early`、`cacheBackend=sqlite`、`dictionaryEnabled=true`、`cacheStats.dictionary = {phrases:825, glossary:0, fuzzyCandidates:824, lastError:""}`、弹窗复选框默认勾选、设置页缓存状态显示“短语包 825 条 · 命中 0（精确 0）”；证据 `release-1.2.7/verify/win-1.2.7-portable-probe.png(.log)`。
### 1.2.8 缓存治理 / 断句完整度 / Smart Turn 测试结果（2026-12-19）

- 单元测试：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js tests/translation-dictionary.test.js tests/smart-turn.test.js` → **57/57 PASS**。新增覆盖：`evaluateSentenceCompleteness` / `decideSilenceEndpoint`（完整/未完成/不确定、日/韩规则、英文虚词结尾）、`shouldEarlyFinalizePartial` 最长/最新假设与强完整句门槛、`isPersistableCacheSource` 长度下限、`createTranslationSingleflight` 合并并发、`getCacheStats` async 返回、v3 key（NFKC + 术语哈希）、legacy v2 key 形状、SQLite `cumulativeHits`/`hitRows`、`memoryOnly` 读写、术语表哈希；`tests/smart-turn.test.js` 新增音频窗口构建、缺失模型降级与真实模型推理 3 条。
- Smart Turn 真实音频概率探针（`%TEMP%\smart-turn-probe.js`，模型加载 51ms）：
  - `test_wavs_ja.wav` 25/50/70/85/100% = 0.072/0.107/0.982/0.990/0.991；
  - `ko_live.wav` = 0.013/0.008/0.772/0.795/0.956；
  - `pack_en.wav` = 0.513/0.979/0.733/0.008/0.987；
  - `pack_ja.wav` = 0.064/0.106/0.174/0.009/0.966。
- 真实 SenseVoice + LM Studio `hy-mt2-1.8b` e2e：
  - 日文 `pack_ja.wav`（3 句，`pack-ja-128c.txt`）：final 全部 `dictionary hit layer=exact`（大家好 / 那么开始吧 / 今天就到这里），finalTimes **1976 / 4553 / 6927ms**，requests=3（草稿预览）；收句 reason `silence_complete` / `early_punct` / `silence_complete`；Smart Turn ready。
  - 英文 `pack_en.wav`（4 句，`pack-en-128.txt`）：全部 `silence_complete`，finalTimes **1602 / 4002 / 6186 / 8678ms**，requests=0，全部短语包 exact。
  - 韩语 `ko_live.wav`（3 句，`ko-live-128.txt`）：finalTimes **4105 / 7915 / 8090ms**，requests=6，SQLite 落盘 2 条（长句 3424ms `reason=maxlen`；短尾 3 字句 `silence_turn`，turn=0.99，352ms；草稿/短碎片不落盘）；Smart Turn ready。
- 持久化缓存双会话 e2e（`e2e-cache-128.js`，同 dataDir 新建第二个引擎，`ko_live.wav`）：
  - cold：`requests=6 sqliteEntries=2 cumulativeHits=0 hitRows=0 writes=2`；
  - warm：`requests=4 sqliteEntries=2 cumulativeHits=2 hitRows=2 diskHits=2 memHits=0 writes=0`，`PASS_CHECKS` 全 true（coldHadRequests / coldSqliteEntries=2 / warmDiskHits=2 / warmCumulativeHits=2 / warmHitRows=2 / warmFewerRequests）。
- 旧 v2 缓存读透迁移 e2e（`e2e-legacy-128.js`，预置 2 条 v2 韩语译文行）：final 复用旧译文，requests=4，`sqlite entries=4 (2 v2 + 2 v3)`、`cumulativeHits=2`、`hitRows=2`、`diskHits=2`、`writes=2`；日志 2 条 `translate cache migrated v2->v3 layer=sqlite`；`PASS_CHECKS` 全 true。
- 音乐/语音集成回归（`integration-128.js`）**7/7 PASS**：A 纯音乐 final“音乐”0 翻译请求且有 preview；B 中文非音乐；C 英文翻译；D 音乐+人声非音乐；E Whisper 纯音乐；F Whisper 英文翻译。期间发现并修复 pending 端点无 timer 唤醒导致音频停止后不收句的问题。
- 便携 exe 干净 profile 探针：exit=0；`version=1.2.8`；SenseVoice + Whisper 双引擎 ready；`smartTurn={ready:true,loading:false,error:"",threshold:0.5,lastMs:0,model:"smart-turn-v3.2-int8.onnx"}`；`cacheStats` backend/effective=sqlite、memoryEntries=0、sqlite `{entries:0,fileBytes:57496,cumulativeHits:0,hitRows:0}`、dictionary `{phrases:825,glossary:0,glossaryHash:"none",fuzzyCandidates:824}`；弹窗打开，复选框默认勾选，缓存状态文本含“SQLite 本地持久化 · 内存 0 条 · 磁盘 0 条 · 0.05 MB · 命中 0（内存 0 / 磁盘 0）· 未命中 0 · 短语包 825 条 · 命中 0（精确 0） · 语义断句 Smart Turn 已就绪”；日志 `smart-turn ready ... loadMs=612`。证据 `release-1.2.8/verify/win-1.2.8-portable-probe.png(.log)`。
- 打包结构核对：`resources/smart-turn/models/{smart-turn-v3.2-int8.onnx(11,123,370),config.json(1079),LICENSE(1406)}`；`app.asar.unpacked/node_modules/onnxruntime-node/bin/napi-v3` 仅 `win32/x64`；`sherpa-onnx-node`、`sherpa-onnx-win-x64` 均在；`npm ls --depth=0` 干净（含 `onnxruntime-node@1.20.1`）。
- 注意：便携 exe 探针日志是追加写，重跑前先清空旧 `.png.log` 再取单次记录；1.2.8 的 `.png.log` 已整理为单次干净运行。

### 1.2.9 默认翻译模型测试结果（2026-12-19）

- 单元测试：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js tests/translation-dictionary.test.js tests/smart-turn.test.js` → **58/58 PASS**。新增用例校验 `DEFAULT_SUBTITLE_CONFIG.model === 'hy-mt2-1.8b'`、缺省/空白模型名补新默认、自定义模型名保留、旧 `state.json` 无 `model` 字段时补新默认。
- 默认配置真实 LM Studio 冒烟（不显式传模型名，直接使用 `DEFAULT_SUBTITLE_CONFIG`）：`subtitle.testTranslation()` 返回 `{"ok":true,"model":"hy-mt2-1.8b","ms":430,"translation":"大家好，欢迎观看直播。","error":""}`。
- Windows 1.2.9 便携包干净 profile 探针（`release-1.2.9/verify/win-1.2.9-portable-probe.png(.log)`）：exit=0；`version=1.2.9`；`cfg.model="hy-mt2-1.8b"`、`state.config.model="hy-mt2-1.8b"`、弹窗 `#subtitleModel` 值 `hy-mt2-1.8b`、`modelDefaultOk=true`；`subtitleTest(cfg)` 返回 `{ok:true, model:"hy-mt2-1.8b", ms:499, translation:"大家好，欢迎观看直播。"}`；`baseUrl=http://127.0.0.1:1234/v1`、`apiKeyEmpty=true`、`engine=auto`、`previewMode=early`、`dictionaryEnabled=true`、`cacheBackend=sqlite`；双 ASR 与 Smart Turn ready；缓存状态文案与短语包 825 条正常。

### 1.2.10 Hy-MT3 / 字幕体验测试结果（2026-12-20）

- 单元测试：`node --test tests/music-classification.test.js tests/translation-scheduling.test.js tests/translation-cache-store.test.js tests/translation-dictionary.test.js tests/smart-turn.test.js tests/subtitle-export.test.js` → **63/63 PASS**。新增/更新断言覆盖：默认模型 `hy-mt3-1.8b` 与默认地址 `http://192.168.0.3:1234/v1`；旧 loopback `:1234/v1` 自动迁移且自定义地址/模型保留；官方单轮 prompt 无 system/上下文、采样参数、动态 `max_tokens`、占位符专用指令；p2 缓存 key 与旧 p1 隔离；overlay 配置校验（默认关闭/字号/透明度）；TXT/CSV/SRT 导出（BOM、字段、时间格式、重叠裁剪、过滤 discard/音乐）。
- 真实 LM Studio 冒烟（`192.168.0.3:1234/v1`、默认配置、`hy-mt3-1.8b`）：`testTranslation` → `{"ok":true,"model":"hy-mt3-1.8b","ms":210,"translation":"大家好，欢迎来到直播。"}`；干净 profile 探针内 `subtitleTest` → `{"ok":true,"model":"hy-mt3-1.8b","ms":98,"translation":"大家好，欢迎收看直播。"}`。
- 真实 SenseVoice + LM Studio `hy-mt3-1.8b` e2e（100ms 切片）：
  - 韩语 `ko_live.wav`：首译文 1284ms（草稿字典命中），final 4117 / 8262 / 8331ms，requests=6，SQLite 2 条，短语包 exact 4 次，翻译 final 179ms；对照 1.2.8/hy-mt2 final 4105/7915/8090ms（同量级，LM Studio 调度有抖动）。
  - 日语 `test_wavs_ja.wav`：首译文 1701ms，final 5194 / 7084ms，requests=5，投机复用正常，翻译质量正常。
- 持久化缓存 cold/warm（同 dataDir 新建第二引擎）：cold `requests=6 sqliteEntries=2 cumulativeHits=0 hitRows=0 writes=2`；warm `requests=4 sqliteEntries=2 cumulativeHits=2 hitRows=2 diskHits=2 writes=0`；`PASS_CHECKS` 全 true，p2 key 生效、旧 p1 不干扰。
- Windows 1.2.10 便携包干净 profile 探针（`release-1.2.10/verify/win-1.2.10-portable-probe.png(.log)`）：exit=0；`version=1.2.10`；`cfg/state.config/弹窗输入框` 均为 `hy-mt3-1.8b` + `http://192.168.0.3:1234/v1`，`modelDefaultOk=true`；`subtitleTest` ok 98ms；双 ASR 与 Smart Turn ready；缓存状态 SQLite/短语包 825 条正常；`overlayControlsPresent=true`、重开弹窗默认关闭、字号 24px、透明度 85%、导出选项 `["csv","srt","txt"]`、空记录点击导出提示“暂无可导出的字幕记录…”；`overlayCheck`：开启后 `{enabled:true,created:true,visible:false}` → sync 后 `{visible:true,lineCount:2,config:{fontSize:24,opacity:0.85,showOriginal:true}}` → 关闭后 `{enabled:false,visible:false}`。悬浮窗离线渲染预览 `release-1.2.10/verify/win-1.2.10-overlay-preview.png`（900×180，两行双语）已目视检查。
- 构建产物：`release-1.2.10/TV-Atlas-1.2.10-win-x64.exe`，**427,047,082 bytes**，SHA-256 `73B3EE34EA236412C3F1BF74654D960056CFDFE542B42EEB64D048D39DF38DC6`。

### 1.2.11 多平台打包与一键升级测试结果（2026-12-20）

- 单元测试：`node --test` → **73/73 PASS**（原 63 + 新增 `tests/updater.test.js` 10 条，全部 mock fetch、不访问外网）。覆盖 semver 比较、平台/架构映射与 `expectedAssetName`、精确/兜底资产选择、GitHub API latest 解析、缺目标资产返回 `assetError`、Atom 回退、资产 URL 白名单与非法文件名拒绝、下载进度 + SHA-256 + 已有文件复用、digest 不匹配清理 `.part`。
- 开发版 Electron 探针（`?debug=1`，干净 `--user-data-dir`）：打开更新弹窗 → `checkForUpdates` 真实访问 GitHub API（`source=api`，最新 `v1.2.10`），当前开发版本 `1.2.11` 高于最新 Release → `phase=up-to-date`、`modalVisible=true`、DOM 按钮/弹窗关闭图标均渲染；修复 `[hidden]` 被 `.sub-field { display:flex }` 覆盖导致“更新说明”空框可见的问题。
- 模拟可用更新 UI 探针（开发态通过 debug hook 注入 `available` 状态）：`status="发现新版本 v1.2.12（当前 v1.2.11） · Windows x64 便携版 · 407.3 MB"`、`notesHidden=false`、`installHidden=false`、按钮文案“下载并一键升级”、顶部更新图标 `has-update=true` 红点；截图确认布局正常。
- Windows 1.2.11 便携包干净 profile 探针（`release-1.2.11/verify/win-1.2.11-portable-probe.png(.log)`）：exit=0；`beforePhase=idle`、`resultPhase=up-to-date`、`modalVisible=true`、`statusText="当前版本 v1.2.11 高于 GitHub 最新 Release v1.2.10，无需更新"`、`current="v1.2.11"`、`platform="Windows x64"`、`source="api"`、`error=""`。
- Linux 1.2.11 AppImage headless 探针（远端解包 `--appimage-extract` + `--ozone-platform=headless`，证据 `release-1.2.11/verify/linux-1.2.11-headless.png(.log)`）：`LINUX_PROBE_EXIT=0`；`resultPhase=up-to-date`、`modalVisible=true`、`current="v1.2.11"`、`platform="Linux x64"`、`statusText="当前版本 v1.2.11 高于 GitHub 最新 Release v1.2.10，无需更新"`、`source="api"`、`error=""`。
- macOS 1.2.11 zip 结构验证（远端构建目录，x64 / arm64）：`unzip -tq` 两个 zip 均 “No errors detected”；`file` 主程序分别为 `Mach-O 64-bit x86_64` / `Mach-O 64-bit arm64`；`Info.plist` `CFBundleShortVersionString` 与 `CFBundleVersion` 均为 `1.2.11`；Resources 含 `app.asar`、`app.asar.unpacked`、`smart-turn/models`（及 whisper/sensevoice 模型目录）；本地用 `@electron/asar` 检查 arm64 zip 的 `app.asar` 含 `updater.js`、`renderer/app.js`，`package.json` 版本 `1.2.11`。未在真实 macOS 设备上执行 GUI 启动/替换升级。
- GitHub Actions workflow：`js-yaml` 解析 `.github/workflows/build-release.yml` 成功，jobs=`windows-x64,linux-x64,macos`。
- 构建环境备注：远端 Docker `node:20-slim` 不包含 1.2.4+ 单测依赖的 `node:22` `node:sqlite`，首次在容器跑 `npm test` 有 9 条 SQLite 相关失败（64/73），因此远端交叉构建仅构建不跑测试；本地 Windows Node 22 全量 73/73 通过，CI workflow 使用 Node 22 可跑全量测试。
- 构建产物（见下表）：Windows exe **427,059,819 bytes**，Linux AppImage **375,392,705 bytes**，macOS x64 zip **363,280,231 bytes**，macOS arm64 zip **359,129,395 bytes**；四者 GitHub API 上传后 digest 与本地 SHA-256 核对一致。

### 1.2.12 旧配置默认翻译模型迁移测试结果（2026-12-20）

- 单元测试：`node --test` → **74/74 PASS**（本地 Windows Node 22）。新增 1 条迁移单测覆盖：`DEFAULT_SUBTITLE_CONFIG.model === 'hy-mt3-1.8b'` 且 `defaultsVersion === 2`；无版本旧配置 `hy-mt2-1.8b` / `qwen3-4b-instruct-2507`（含大小写/空白）迁移到 `hy-mt3-1.8b`；旧 loopback `http://127.0.0.1:1234/v1` 迁移到 `http://192.168.0.3:1234/v1`；自定义模型保留；写入 `defaultsVersion:2` 后手动改回 `hy-mt2-1.8b` 保留；`sanitizeSubtitleConfig({model:'hy-mt2-1.8b'}, DEFAULT_SUBTITLE_CONFIG)` 保留。
- Windows 1.2.12 便携包旧配置迁移探针（`release-1.2.12/verify/win-1.2.12-legacy-migration-probe.png(.log)`，独立 `--user-data-dir` 预置旧 `state.json`）：`version="1.2.12"`；`configFromApp.baseUrl="http://192.168.0.3:1234/v1"`、`configFromApp.model="hy-mt3-1.8b"`、`defaultsVersion=2`；打开字幕设置 `modalHidden=false`、`subtitleModel.value="hy-mt3-1.8b"`、`subtitleBaseUrl.value="http://192.168.0.3:1234/v1"`（截图目视确认）；随后在 UI 手动保存 `hy-mt2-1.8b`，返回 `manualSaveAfterMigration.model="hy-mt2-1.8b"` / `defaultsVersion=2`，profile `state.json` 为 `model=hy-mt2-1.8b, defaultsVersion=2`，验证一次性迁移与手动选择保留。
- Windows 1.2.12 便携包干净 profile 探针（`release-1.2.12/verify/win-1.2.12-clean-probe.png(.log)`）：`version="1.2.12"`，默认配置/弹窗均为 `hy-mt3-1.8b` + `http://192.168.0.3:1234/v1` + `defaultsVersion=2`。
- Linux 1.2.12 AppImage 远端 headless 探针（`release-1.2.12/verify/linux-1.2.12-headless.png(.log)`，`--appimage-extract` + `--ozone-platform=headless`）：`LINUX_PROBE_EXIT=0`；预置旧配置启动后 `[exec]` 输出 `version="1.2.12"`、`config.baseUrl="http://192.168.0.3:1234/v1"`、`config.model="hy-mt3-1.8b"`、`config.defaultsVersion=2`；`STATE_AFTER` 读取 profile `state.json` 同样为 `baseUrl=http://192.168.0.3:1234/v1, model=hy-mt3-1.8b, defaultsVersion=2`；主窗口截图目视正常。Linux 不启用字幕（设置弹窗不可打开，`modalHidden=true`/输入框空），不影响迁移断言。
- macOS 1.2.12 zip 结构验证（x64 / arm64）：`TV-Atlas-1.2.12-mac-x64.zip`、`TV-Atlas-1.2.12-mac-arm64.zip` `unzip -tq` 均 “No errors detected”；`file` 主程序分别为 `Mach-O 64-bit x86_64` / `Mach-O 64-bit arm64`；`Info.plist` `CFBundleShortVersionString` 与 `CFBundleVersion` 均为 `1.2.12`；Resources 含 `app.asar`、`app.asar.unpacked` 及 `sensevoice`/`whisper`/`smart-turn` 模型目录；本地 `@electron/asar` 解出两包 `app.asar` 均验证 `package.json` 版本 `1.2.12`、包含 `updater.js` 与 `renderer/app.js`、`subtitle.js` 含 `SUBTITLE_CONFIG_VERSION = 2` / `migrateLegacySubtitleDefaults` / 默认 `hy-mt3-1.8b`、`main.js` 调用迁移函数。未在真实 macOS 设备上执行 GUI 启动/替换升级。
- 构建产物：Windows exe **427,060,146 bytes**，Linux AppImage **375,392,686 bytes**，macOS x64 zip **363,280,508 bytes**，macOS arm64 zip **359,129,672 bytes**；本地 SHA-256 见下表。

## 3. 打包检查

```powershell
# Windows（当前 package.json 版本 1.2.12）
npm run dist
# 产物：dist\TV-Atlas-1.2.12-win-x64.exe
# 保留旧版时指定独立输出目录：
npx electron-builder --win portable --x64 --config.directories.output=release-1.2.12
```

- `extraResources`：`sensevoice/models/sense-voice` → `resources/sensevoice/models/sense-voice`；`whisper/models` → `resources/whisper/models`；`smart-turn/models` → `resources/smart-turn/models`（1.2.8 新增）。
- `asarUnpack`：两个 worker 脚本 + `node_modules/**`（含 `sherpa-onnx-node`、`sherpa-onnx-win-x64`、`onnxruntime-node`、`ioredis`）；`build.files` 包含 `translation-cache-store.js`（1.2.4）、`smart-turn.js`（1.2.8）、`subtitle-export.js`（1.2.10）、`updater.js`（1.2.11）。
- 检查 `win-unpacked/resources` 下模型（含 `smart-turn/models/LICENSE`）与 `app.asar.unpacked` 文件存在；1.2.0 便携 exe 实际体积 418,616,220 bytes（约 399.2 MB，比 1.1.3 的约 249 MB 增加约 170 MB，主要为 SenseVoice int8 模型与 sherpa-onnx 原生库）；1.2.1 为 418,617,743 bytes；1.2.2 为 418,619,203 bytes；1.2.3 为 418,621,695 bytes；1.2.4 为 418,778,011 bytes；1.2.5 为 418,780,247 bytes（SHA-256 `2A43EDDE8D67DFFCE6DE9E2220FDF8D364498EC2BF1DCA1F3C94E37C21547003`）；1.2.6 为 418,788,471 bytes（SHA-256 `0AC03649E23A2BCC4CFD369C7D06A6437EF26CEA397D2AA5464E2752DC2D77E9`）；1.2.7 为 418,796,562 bytes（SHA-256 `149F6B70F05C8DA0FDA9623A44E20706780B2B9D87E4A6F2AA5F1BF6C7FD72F7`）；1.2.8 为 **427,040,301 bytes**（SHA-256 `7A8B6E5C65EFA942259AF557B878DACFABF8306F16DA8D27F7AD801181818E70`，增量约 8.2MB 主要为 Smart Turn int8 模型与 onnxruntime-node win32 运行时）；1.2.9 为 **427,040,296 bytes**（SHA-256 `482539B3E0D96167421D9C2F596B743032E8D722CA14B4043249114B0B3CE988`，仅默认模型与版本元数据变化，体积基本一致）；1.2.10 为 **427,047,082 bytes**（SHA-256 `73B3EE34EA236412C3F1BF74654D960056CFDFE542B42EEB64D048D39DF38DC6`，新增悬浮窗资源/导出模块，体积 +6.8KB）；1.2.11 为 **427,059,819 bytes**（SHA-256 `8F9BBD671F337434DD6FFC03FDCCE44792B97932EDCA49BD6B7A1B06ABCADF59`，新增更新器/更新弹窗 UI，体积 +12.7KB）；1.2.12 为 **427,060,146 bytes**（SHA-256 `EC8D962D6E9817847BDEE6F7953D42DA40A9E55FF78197EB513EE319E5D7A9F1`，新增默认模型版本迁移，体积 +327 bytes）。
- 旧版本 `dist\TV-Atlas-1.1.3-win-x64.exe`、`release-dist\` 内 1.1.3 资产、`release-1.2.0/` 四平台资产、`release-1.2.1/`、`release-1.2.2/`、`release-1.2.3/`、`release-1.2.4/`、`release-1.2.5/`、`release-1.2.6/`、`release-1.2.7/`、`release-1.2.8/`、`release-1.2.9/`、`release-1.2.10/`、`release-1.2.11/` **不要删除或覆盖**；1.2.12 输出到 `release-1.2.12/`（已加入 `.gitignore`）。
- 1.2.11 多平台产物（本地 `release-1.2.11/` 与 GitHub Release `v1.2.11`）：
  | 文件 | 大小（bytes） | SHA-256 |
  | --- | ---: | --- |
  | `TV-Atlas-1.2.11-win-x64.exe` | 427,059,819 | `8F9BBD671F337434DD6FFC03FDCCE44792B97932EDCA49BD6B7A1B06ABCADF59` |
  | `TV-Atlas-1.2.11-linux-x64.AppImage` | 375,392,705 | `8F7A77F6A451A69572541E6140B277F9980B0071BCB1BABF44FFAECA537CA178` |
  | `TV-Atlas-1.2.11-mac-x64.zip` | 363,280,231 | `9187970DD7939BA623239E5C946B4892CC998047C4E4F800CB0DD2C9F71CC632` |
  | `TV-Atlas-1.2.11-mac-arm64.zip` | 359,129,395 | `804DE9E36B353E5718D61FF0D092FB0DCC6F893DADCD94CD678C70352F753214` |
- 1.2.12 多平台产物（本地 `release-1.2.12/`，GitHub Release `v1.2.12` 已发布）：
  | 文件 | 大小（bytes） | SHA-256 |
  | --- | ---: | --- |
  | `TV-Atlas-1.2.12-win-x64.exe` | 427,060,146 | `EC8D962D6E9817847BDEE6F7953D42DA40A9E55FF78197EB513EE319E5D7A9F1` |
  | `TV-Atlas-1.2.12-linux-x64.AppImage` | 375,392,686 | `D5854231D7AC23212FCBB5C842086CB50C9BAB0CE881B54A2F77E995F653A0FA` |
  | `TV-Atlas-1.2.12-mac-x64.zip` | 363,280,508 | `2782D638677363F0875F16475E344F702FD4CCC9D3B458C20ED3678634393FC5` |
  | `TV-Atlas-1.2.12-mac-arm64.zip` | 359,129,672 | `FE199F25377F0FC868C467FF5FA64B7186CD4DF977B9EF49F8CB07A3CFF631BB` |
- GitHub Actions：`.github/workflows/build-release.yml`（`workflow_dispatch`，输入 `release_tag` 可选）包含 windows-x64 / linux-x64 / macos 三个 job，统一执行 `npm ci`、`npm run model:fetch`、`npm test`、electron-builder 与 artifact 上传；填写 `release_tag` 时额外 `gh release upload --clobber` 上传到已有 Release。本次实际发布包由本机 Windows + 远端 Docker 交叉构建产出，workflow 留作后续统一 CI 复现入口。

### Linux / macOS 交叉构建（2026-12-18 实际流程）

在没有 Node 的 Linux 服务器上使用 Docker `node:20-slim` 挂载工程目录 `/proj` 构建：

```bash
docker run --rm \
  -v /tmp/tv120-build/proj:/proj -w /proj \
  -e ONNXRUNTIME_NODE_INSTALL_CUDA=skip \
  -e npm_config_onnxruntime_node_install_cuda=skip \
  -e ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
  -e ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
  -e npm_config_registry=https://registry.npmmirror.com \
  node:20-slim bash -c 'set -e; npm install --no-audit --no-fund; npx electron-builder --linux AppImage --x64; npx electron-builder --mac zip --x64 --arm64'
```

关键坑：

- `onnxruntime-node@1.20.1` 的 `postinstall` 在 Linux x64 默认会从 GitHub 下载 CUDA EP（`onnxruntime-linux-x64-gpu-1.20.1.tgz`）；服务器无法访问 GitHub 时 `npm install` 会超时失败。本项目只用 CPU 推理，设置 `ONNXRUNTIME_NODE_INSTALL_CUDA=skip`（或 `npm_config_onnxruntime_node_install_cuda=skip`）跳过下载即可正常安装。
- 需要在项目内预先准备模型：`whisper/models`（可复用旧构建目录）与 `sensevoice/models/sense-voice/{model.int8.onnx,tokens.txt,LICENSE,MODEL_LICENSE.txt}`；模型不提交 Git，构建时会被 `extraResources` 复制进包。
- 交叉构建的 macOS 包未签名；Linux/macOS 均不启动字幕引擎，但仍沿用统一 `extraResources` 与 `asarUnpack` 配置（`node_modules/**`、两个 worker、双模型资源）。Linux 构建安装的是 `sherpa-onnx-linux-x64`；macOS 包中 `onnxruntime-node` 的 linux/darwin 二进制被 `package.json` 的 files 排除规则排除，仅含 win32 二进制；由于非 Windows 不加载字幕 worker，不影响启动，后续启用跨平台字幕时需按目标平台调整打包配置。
- `electron-builder` 的 macOS `zip` + `compression: maximum` 解压/压缩较慢（两个 zip 各约 350 MB），构建时预留时间；`TV-Atlas-1.2.0-linux-x64.AppImage` 约 367 MB，macOS x64 zip 355 MB、arm64 zip 351 MB。

### 1.2.11 Linux / macOS 交叉构建记录

- 在远端 `/tmp/tv120-build/proj-1.2.11` 新建工程目录（不覆盖旧 `/tmp/tv120-build/proj` 与旧 dist）；从旧目录复制 `sensevoice/models/sense-voice`、`whisper/models/onnx-community`，`smart-turn/models`（11MB）随源码压缩包上传。
- 实际容器命令（`node:20-slim`，挂载 `/tmp/tv120-build/proj-1.2.11:/proj`，跳过 onnxruntime CUDA 下载与镜像加速，`CSC_IDENTITY_AUTO_DISCOVERY=false`）：
  ```bash
  npm install --no-audit --no-fund
  npx electron-builder --linux AppImage --x64
  npx electron-builder --mac zip --x64 --arm64
  ```
- 注意：容器 Node 20 不含 `node:sqlite`，1.2.4+ 的 `tests/translation-cache-store.test.js` 等会失败（本环境实测 64/73），因此交叉构建容器内不跑完整 `npm test`；测试在本地 Node 22 全量 73/73 通过。后续统一使用 GitHub Actions（Node 22）时可执行全量测试。
- 产物从远端 `dist/` 下载到本地 `release-1.2.11/`，对四个文件重算 SHA-256 并与远端 `sha256sum` 完全一致；Linux AppImage 在远端 `--appimage-extract` 后 headless 探针通过（截图与日志见 `release-1.2.11/verify/linux-1.2.11-headless.png(.log)`）；macOS zip 在远端做 `unzip -tq`、`file` 架构、`Info.plist` 版本与 Resources 模型检查，本地抽取 app.asar 校验 `updater.js` 与 `package.json` 版本。

### 1.2.12 Linux / macOS 交叉构建记录

- 在远端 `192.168.0.50` 新建 `/tmp/tv120-build/proj-1.2.12`（旧 `/tmp/tv120-build` 已被系统清理，不涉及旧发布包：四平台 1.2.11 产物已保存在本机 `release-1.2.11/`）。上传源码包 `tv-atlas-1.2.12-src.tgz`（含 `smart-turn/models` 11MB，排除 `node_modules`/`release-*`/`dist`/本地 ASR 模型），并从本机补传 `sensevoice/models/sense-voice`（229M）与 `whisper/models/onnx-community`（77M）。
- 容器命令与 1.2.11 相同（`node:20-slim`，挂载 `/tmp/tv120-build/proj-1.2.12:/proj`，`ONNXRUNTIME_NODE_INSTALL_CUDA=skip`、镜像加速、`CSC_IDENTITY_AUTO_DISCOVERY=false`）：
  ```bash
  npm install --no-audit --no-fund
  npx electron-builder --linux AppImage --x64
  npx electron-builder --mac zip --x64 --arm64
  ```
- 产物从远端 `dist/` 下载到本地 `release-1.2.12/`：Linux AppImage 375,392,686 bytes、macOS x64 zip 363,280,508 bytes、macOS arm64 zip 359,129,672 bytes（与 1.2.11 相比仅几个字节差异，符合仅迁移逻辑/版本元数据改动）；Linux 在远端 `--appimage-extract` 后执行旧配置迁移 headless 探针，`[exec]` 与 `STATE_AFTER` 均确认 `192.168.0.3` / `hy-mt3-1.8b` / `defaultsVersion:2`；macOS 两包在本地做 `unzip -tq`、`file` 架构、`Info.plist` 版本、资源目录与 `app.asar` 解包检查（版本、`updater.js`、迁移函数和默认模型均存在）。

Linux 包可无显示环境验证：

```bash
# 解包 AppImage
./TV-Atlas-1.2.0-linux-x64.AppImage --appimage-extract
# 启动探针（截图 + JS 执行，exit=0 后自动退出）
TV_ATLAS_SCREENSHOT=/tmp/shot.png TV_ATLAS_EXEC=/tmp/probe.js TV_ATLAS_QUIT_AFTER_SHOT=1 \
  ./squashfs-root/tv-atlas --no-sandbox --disable-gpu --ozone-platform=headless \
  --user-data-dir=/tmp/tv-profile
```

macOS 包在 Linux 上可做结构验证：`unzip -t`、`Info.plist` 的 `CFBundleShortVersionString/CFBundleVersion`、`file` 检查主程序架构（x86_64 与 arm64）、解出 `app.asar` 后用 `@electron/asar` 检查 `package.json` 版本与文件列表、核对 `Resources/{sensevoice,whisper}` 模型及许可。真实 macOS 运行与签名需在 macOS 设备上完成。

## 4. 发布流程

1. 更新版本号（`package.json`、`package-lock.json`）与各平台 `artifactName`。
2. `git status` 确认未暂存 `whisper/models/`、`sensevoice/models/`、`dist/`、`state.json`、token 文件等。
3. 提交并推送 `origin`（GitHub 公开仓库；内网 Gitea 镜像仓库已于 2026-12-18 删除）。
4. GitHub 创建 Release（tag `v1.2.0`），上传四个平台包（Windows exe、Linux AppImage、macOS x64 zip、macOS arm64 zip）。大文件直传若不稳：
   ```powershell
   curl.exe -X POST -H "Authorization: token <TOKEN>" -H "Content-Type: application/octet-stream" `
     --data-binary "@release-1.2.0\TV-Atlas-1.2.0-linux-x64.AppImage" --limit-rate 8M -H "Expect:" --http1.1 -4 `
     "https://uploads.github.com/repos/fuermos/tv-atlas-extended/releases/<ID>/assets?name=TV-Atlas-1.2.0-linux-x64.AppImage"
   ```
   token 只从本机仓库外的凭据文件读取，不写进仓库或文档；macOS 两个 zip 同理，逐个上传（本次三个新包分别约 85s / 73s / 78s）。
5. 内网 Gitea 镜像已删除（2026-12-18 释放空间），只维护 GitHub Release；历史记录中的 Gitea Release id 不再有效。
6. 用 GitHub API 与匿名页面验证 Release 与附件状态（本次 `state=uploaded`、size 与本地一致）。
7. 更新 `HANDOFF.md`、`README.md` 与 `docs/wiki/releases/v1.2.0.md` 的最终发布记录。
8. 已发布记录（2026-12-18）：`v1.2.2` Release id `487399501`，Windows 资产 id `899365663`（`state=uploaded`，418,619,203 bytes）；`v1.2.6` Release id `487915766`，tag 指向 `f1482be`，Windows 资产 id `901184585`（`state=uploaded`，418,788,471 bytes，下载 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.6/TV-Atlas-1.2.6-win-x64.exe>）；`v1.2.7` Release id `487998884`，tag 指向 `54c5981`，Windows 资产 id `901423886`（`state=uploaded`，418,796,562 bytes，下载 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.7/TV-Atlas-1.2.7-win-x64.exe>）；1.2.1、1.2.3、1.2.4、1.2.5 仍为本地测试构建（未创建 tag / Release）；未构建 Linux / macOS 1.2.4+。`v1.2.8`（2026-12-19）已发布 Windows 便携包：Release id `488762872`，tag 指向 `262f849`，Windows 资产 id `904337900`（`state=uploaded`，427,040,301 bytes，API digest `sha256:7a8b6e5c...818e70` 与本地一致，下载 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.8/TV-Atlas-1.2.8-win-x64.exe>），详见 [releases/v1.2.8.md](releases/v1.2.8.md)。
`v1.2.9`（2026-12-19）已发布 Windows 便携包：Release id `489139880`，tag `v1.2.9` 指向 `316105a`，Windows 资产 id `906233872`（`state=uploaded`，427,040,296 bytes，API digest `sha256:482539b3...3ce988` 与本地一致，下载 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.9/TV-Atlas-1.2.9-win-x64.exe>），详见 [releases/v1.2.9.md](releases/v1.2.9.md)。
`v1.2.10`（2026-12-20）已发布 Windows 便携包：Release id `489636369`，tag `v1.2.10` 指向 `66b760ced5172c1e31c57bf58afe64169b35debd`，Windows 资产 id `908674166`（`state=uploaded`，427,047,082 bytes，API digest `sha256:73b3ee34ea236412c3f1bf74654d960056cfdfe542b42eeb64d048d39df38dc6` 与本地 SHA-256 一致，下载 <https://github.com/fuermos/tv-atlas-extended/releases/download/v1.2.10/TV-Atlas-1.2.10-win-x64.exe>），临时部署 key 已删除并确认 `DEPLOY_KEYS_REMAIN=0`；详见 [releases/v1.2.10.md](releases/v1.2.10.md)。
`v1.2.11`（2026-12-20）发布四平台包：Release id `489695101`，tag `v1.2.11` 指向提交 `66a484cb59124a7b5179933029bc770926dc46f0`；四个资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows x64 便携 exe（asset id `908975634`，427,059,819 bytes）、Linux x64 AppImage（asset id `908981303`，375,392,705 bytes）、macOS x64 zip（asset id `908989291`，363,280,231 bytes）、macOS arm64 zip（asset id `908994164`，359,129,395 bytes）；临时部署 key 已删除并确认 `DEPLOY_KEYS_REMAIN=0`；详见 [releases/v1.2.11.md](releases/v1.2.11.md)。
`v1.2.12`（2026-12-20）发布四平台包：Release id `489849852`，tag `v1.2.12` 指向提交 `e092f204f05fd6fa6de54dba28e20b0a0dc766c6`；四个资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows x64 便携 exe（asset id `909801792`，427,060,146 bytes）、Linux x64 AppImage（asset id `909809497`，375,392,686 bytes）、macOS x64 zip（asset id `909816672`，363,280,508 bytes）、macOS arm64 zip（asset id `909824124`，359,129,672 bytes）；临时部署 key 已删除并确认 `DEPLOY_KEYS_REMAIN=0`；详见 [releases/v1.2.12.md](releases/v1.2.12.md)。
9. 推送注意：本机 `github.com:443` HTTPS 被重置、`api.github.com:443` 与 SSH 22 可用；可用 API 创建临时 repo deploy key 后 `git push ssh://git@github.com/fuermos/tv-atlas-extended.git main:main`，推送后删除临时 key。上传大文件继续用 `uploads.github.com` + `curl --limit-rate 8M -H "Expect:" --http1.1 -4`。
10. 1.2.5 / 1.2.6 已按同一流程推送 `main`；1.2.3 起的本地测试构建默认不创建 tag/Release，需用户确认后再发。

## 5. 已知限制与回滚

- 若打包版 Electron `fork` 子进程失败（例如 Electron fuse 禁用 RunAsNode 或杀软拦截），状态栏会显示“启动失败/已退出”，字幕不可用；可回到 1.1.3 exe（保留在 `dist`/`release-dist`）。排查方向：`subtitle.log`、`TV_ATLAS_DEBUG=1`。
- 部分解码误识别与小语种回退见 [02-technology-options.md](02-technology-options.md) 第 7 节。
- 日志与状态文件只在本机 `%APPDATA%\TV Atlas\`；不要将含个人接口地址/Key 的 `state.json` 或带旧配置的 exe 上传发布。
- 1.2.4 持久化缓存文件 `<dataDir>/translation-cache.sqlite`（及 `-wal`/`-shm`）包含识别原文与译文；默认保留 30 天 / 50,000 条 / 50MB，可在字幕设置点“清空翻译缓存”或切换“仅内存”。不要擅自删除用户缓存或 `.corrupt-<ts>` 备份。
- SQLite 不可用/不可写时 manager 自动回退内存（`stats.effective=memory`），不阻断字幕；损坏库改名保留后重建空库；Redis 不可用时 30 秒内跳过并回退本地 SQLite。回滚旧版本只需换回旧 exe，旧版不读取该 SQLite 文件，互不影响。1.2.8 旧 v2 行在无术语表时可读透迁移到 v3（首次命中的旧行会异步多写一条 v3 行，随后新行参与后续命中）；配置术语表时旧 v2 行不再命中，按 TTL/LRU 自然淘汰，不自动删除用户缓存文件。
- 1.2.8 Smart Turn 模型缺失/损坏时 `smartTurn.ready=false` 且 `error` 有值，端点自动回退文本规则，字幕仍可用；重新执行 `npm run model:fetch:smart-turn` 并重新构建即可恢复。卸载/回滚只需换回 1.2.7 或旧 exe。
- 1.2.11 一键升级：Windows 依赖 PowerShell helper 在当前进程退出后启动下载的新版便携 exe（日志 `<userData>/updates/upgrade.log`）；Linux 自动替换依赖运行在 AppImage 且 `APPIMAGE` 环境变量存在，旧文件保留为 `.bak-<version>-<timestamp>`；macOS 自动替换要求 `.app` 父目录可写且不在 `/Volumes`/AppTranslocation，否则进入 manual 状态定位 zip 由用户手动替换；所有平台安装包均未签名/公证。GitHub API 未认证限额约 60 次/小时，超出时更新器回退 releases.atom（无 digest 校验）。1.2.11 之前的版本没有更新器，需手动下载 1.2.11 一次。
- 1.2.12 默认翻译模型迁移仅在读取旧配置（无 `defaultsVersion` 或 `<2`）时执行一次，只映射 `hy-mt2-1.8b` 与 `qwen3-4b-instruct-2507` 到 `hy-mt3-1.8b`；自定义模型以及迁移后手动选回 `hy-mt2-1.8b`（保存后 `defaultsVersion:2`）不会被再次覆盖。缓存 key 含模型名，迁移后不复用旧模型缓存、也不主动删除旧缓存；旧 `state.json` 若已有其他自定义模型，升级只新增 `defaultsVersion` 字段。
## 6. 1.3.0 测试与发布记录（2026-12-23）

### 6.1 自动化测试与冒烟
- 本地 Windows Node 22 `node --test` → **80/80 PASS**（原 74 + `tests/radio-core.test.js` 5 条：playlist helpers、radio-world 规范化/镜像回退/缓存命中、radio-country/search 国家名整合、radio-random 排除与回退、handleStream M3U/PLS 302 与 HLS 重写；另 +1 条 `translateEnabled` 默认/关闭/旧配置兼容）。
- 源码真实 Radio Browser 冒烟：`de1` 可用；`radio-world` 500 条（首条 `Classic Vinyl HD` US，约 2.9s）、`radio-country JP` 141 条、`radio-search jazz` 161 条、`radio-random` 60 条；Web server `/api/health` = `1.3.0`，`/api` `radio-world` 500 / `radio-search jazz` 161。
- 源码 Electron 探针 `probe-radio-1.3.0.js`（新 profile、端口 9456/9461）：Radio 世界 500 且 `geoCount=440~500`、`kind:'radio'`；搜索 jazz 161；播放 `Jazz24`（AAC 256）经本地 `/stream` relay，readyState 3，`radioStage` 显示台名/元信息/提示；字幕启动 `viewActive=true`、chip `实时字幕 · SenseVoice int8 · 实时低延迟`；收藏 1 / TV 收藏 0、最近 1、切 TV 后 radioStage 隐藏/收藏 0、切回 Radio 保留 1/500；`consoleErrors=[]`。
- UI 探针 `probe-ui-1.3.0.js`（源码 profile `profile-1.3.0-ui-src-1` 与 Windows 便携包 profile `profile-1.3.0-ui-portable-2`，日志 `release-1.3.0/verify/win-1.3.0-portable-ui.log` 与 `.out`）：
  - 主题预设：`midnight/ocean/aurora/forest/ember/dawn` 共 6 个；ocean 后 `body.dataset.theme=ocean`、`--bg=#0b1420`、`--accent=#4aa8d8`、`stateGet().appearance={preset:'ocean',accent:'',background:''}`；自定义 accent `#ff6600`、background `#101c2c` 后计算变量 `--bg=#101c2c`、`--accent=#ff6600`、`--map-bg=#070d14`、`--map-land=#66493b`，`appearance` 持久化 `{preset:'ocean',accent:'#ff6600',background:'#101c2c'}`，两个“跟随主题”按钮显示；dawn 后 `light=true`/`dark=false`、`--bg=#f3ede2`、`--accent=#b0663c`、`--fg=#24201b`、持久化 `{preset:'dawn',...}`；恢复默认后 `midnight`、`appearance={preset:'',accent:'',background:''}`、弹窗关闭。
  - 双开关：收音机播放 `101 SMOOTH JAZZ`（MP3 192，USA）后初始 `ccText=字幕`、`translateText=翻译 开`、`translateSelected=true`、`translationEnabled=true`；点击翻译后 `translateText=翻译`、`selected=false`、view/host `translationEnabled=false`、`config.translateEnabled=false`；启动字幕 `active=true`、`starting=false`、`error=""`、`overlayHidden=false`、`chip="实时字幕 · SenseVoice int8 · 实时低延迟 · 原文"`、`ccText=字幕 开`、`translateText=翻译`；源码运行识别到 `音乐` 行、便携包运行识别到真实语音“昨天把它修好了。”，均 `translation=""`、`pending=false`、`allTranslationsEmpty=true`、`overlayText` 为主字幕（无重复）且 `overlayPayload.lines[].translation` 为原文去重展示；再点翻译后 `translateText=翻译 开`、view/host `translationEnabled=true`、`config.translateEnabled=true`；`consoleErrors=[]`。
  - 截图：`release-1.3.0/verify/ui-portable/theme-ocean.png`（海洋+弹窗）、`theme-custom.png`（#ff6600/#101c2c 自定义+弹窗）、`theme-dawn.png`（晨光浅色）、`radio-translate-off.png`（收音机舞台 + `字幕 开`/`翻译` + “· 原文”与“音乐”单行）；`release-1.3.0/verify/win-1.3.0-portable-radio.png`（便携包收音机舞台 + 字幕 chip）。

### 6.2 四平台构建与验证
- Windows：本机 `npx electron-builder --win portable --x64 --publish never`（`CSC_IDENTITY_AUTO_DISCOVERY=false`）→ `TV-Atlas-1.3.0-win-x64.exe` 427,072,396 bytes，SHA-256 `d7447f8ad8afd155b1fed7358f9c186017058f983a9e73037f8877bb4ad5ff43`。
- Linux/macOS：远端 `192.168.0.50` 新建 `/tmp/tv120-build/proj-1.3.0`（未覆盖旧工程/旧发布），上传 `tv-atlas-1.3.0-src.tgz`（8,980,468 bytes，排除 node_modules/release*/dist/.git/本地 ASR 模型）+ `sensevoice/models/sense-voice`（229M）+ `whisper/models/onnx-community`（77M），Docker `node:20-slim` 执行 `npm install --no-audit --no-fund; npx electron-builder --linux AppImage --x64; npx electron-builder --mac zip --x64 --arm64`（`ONNXRUNTIME_NODE_INSTALL_CUDA=skip`、镜像变量、`CSC_IDENTITY_AUTO_DISCOVERY=false`）。
- Linux AppImage 375,404,999 bytes，SHA-256 `470cc2044b7e53c864051190c2de89f9ab059e6b1b99d8be31a4334f4019a90f`；远端 `--appimage-extract` 后 headless 探针（`release-1.3.0/verify/linux-1.3.0-headless.png(.log)`）：`version=1.3.0`、`sourceSwitch/themeBtn/updateBtn=true`、`ccHidden/translateHidden=true`、切 Radio 后 `radioCount=500`/`firstKind=radio`、主题模态 6 预设、dawn 后 `light=true`/`--bg=#f3ede2`/`--accent=#b0663c`、`state.json` 含 `contentMode:"radio"`、`appearance.preset:"dawn"`、`subtitles.translateEnabled:true`、`hy-mt3-1.8b`/`192.168.0.3:1234/v1`/`defaultsVersion:2`。
- macOS x64 zip 363,292,078 bytes（SHA-256 `81ea1f1b3fb00b3673f869ba96a02722e063015ad5519a9ad0e1b8050cfe0899`）、arm64 zip 359,141,242 bytes（`f27290afc74ebaebdb6aa841af618d7ba1cc362d6a5c044a4559edf7ebe5023d`）；远端 `unzip -tq` 无错误、`file` 为 x86_64/arm64、`Info.plist` 版本 1.3.0；本地拉回 `app.asar` 检查（`release-1.3.0/verify/macos-1.3.0-asar-check.log`）：两包 version 1.3.0、updater/rendererApp/translateEnabledDefault/abortPendingTranslations/subtitleIpc/appearanceState/themePresets/translateButton/radioCore 全为 true。未在真实 macOS 设备上 GUI 启动或执行自动替换。
- 本地与远端 SHA-256 一致（`release-1.3.0/verify/sha256-local.txt` 与远端 sha256sum 对比：Linux/mac x64/mac arm64 一致；Windows 为本机构建哈希）。旧 `release-1.2.0`–`release-1.2.12` 全部保留。
- **GitHub 发布**：main 推送至提交 6591da53b28e9e78e08292ea7aea18f3e90d34a5（临时 deploy key 已删除，DEPLOY_KEYS_REMAIN=0）；创建 Release 1.3.0（release id 493855504，tag 指向同一提交）；四资产上传均为 HTTP 201 / state=uploaded 且 API digest 与本地 SHA-256 一致：Windows asset id 925029377、Linux 925035415、macOS x64 925040866、macOS arm64 925046068；发布页 <https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.3.0>。发布元数据已回填 HANDOFF/README/wiki 并二次提交。

## 7. 1.3.1 测试与发布记录（2026-12-23）

### 7.1 自动化与真实链路
- `node --test` → **81/81 PASS**（新增 1 条 `warm()` 预载单测：SQLite 两条持久化行重启后 `warm()` 载入 2 条内存，首次 lookup 即 memory 命中且 `hits.sqlite=0`）。
- 真实 SenseVoice + 假 OpenAI 流式服务 e2e（`e2e-spec-cache.js`，`test_wavs_en.wav` 16k 单声道 7.15s，按 100ms 实时分块，`dictionaryEnabled:false`，`baseUrl=http://127.0.0.1:<port>/v1`，`cacheBackend:sqlite`）：
  - 第一轮：2 句 final（`The tribal chieftain called for the boy.` / `And presented him with 50 pieces of gold.`），3 次 LLM 请求；
  - 停止并用同 dataDir 新引擎：日志 `translation cache preloaded entries=2 memory=2 layer=sqlite`；
  - 第二轮：2 句 final 全部 `translated=true`，新增 LLM 请求仅 **1 次**（3 → 1）；`translate speculative cache hit chars=40 layer=memory` 1 次、`translate final cache hit` 2 次；1 次为第二句投机候选与最终 ASR 词形差异导致 miss（最终仍命中缓存）；`E2E_SPEC_CACHE_PASS`。
- 收音机 PiP 布局：源码 `probe-radio-layout.js` 输出 `overlapPx=0`、`dockBottomGap=0`、`captionsActive=true`、`chipDisplay=none`、`stagePaddingBottom=124px`；Windows 便携包探针 `release-1.3.1/verify/win-1.3.1-portable-radio.{png,log}` 输出 `version=1.3.1`、`radioWorld.count=500`、搜索 jazz 160、`Jazz24` 播放 readyState=3、`layout.overlapPx=0`、`captionsActive=true`、`chipDisplay=none`、`consoleErrors=[]`。

### 7.2 构建与产物
- Windows：本机 `npx electron-builder --win portable --x64 --publish never`（`CSC_IDENTITY_AUTO_DISCOVERY=false`）→ `TV-Atlas-1.3.1-win-x64.exe` 427,073,497 bytes，SHA-256 `5ABAFD456F9575798379244DF2A0068610E4A3EC0732B15BD8751B7D014AB3D7`。
- Linux/macOS 1.3.1：远端 `192.168.0.50` `/tmp/tv120-build/proj-1.3.1` Docker `node:20-slim` 构建（`--linux AppImage --x64` + `--mac zip --x64 --arm64`）；构建产物、大小、SHA-256、asar 检查与 GitHub Release 元数据待回填。


## 8. 1.5.0 测试与发布记录（2026-12-25）

### 8.1 自动化与探针
- `node --test` → **86 pass / 0 fail**（原 81 + 新增 `tests/artwork-proxy.test.js` 5 条：PNG/JPEG/GIF/WebP 校验与超限/APNG/SVG 拒绝；URL 语法与凭据/非法主机拒绝；DNS 混合/私网/回环/公网/fake-IP 校验；本地 HTTP 服务测试外置 ASR 成功/401/未配置）。
- Windows 源码 Electron 探针（`probe-1.5.0-artwork.js`）：`bridge.artworkUrl=function`、`subtitleTestAsr=function`；代理 URL 返回 `200 image/png` 26259 bytes；`Image` 加载 288×288；`http://127.0.0.1:1/x.png` 经代理返回 403；外置 ASR 测试按钮 `测试外置 ASR 连接` 存在。
- Windows `dist/win-unpacked` 探针结果与源码一致；`resources/` 下 `sensevoice/whisper/smart-turn` 模型目录存在，`app.asar` 含 `artwork-proxy.js`。
- Linux AppImage（`release-1.5.0/verify/linux-1.5.0-headless.log`）：`version=1.5.0`、`platform=linux`、`radioCount=500`、`themeBtn/updateBtn/sourceSwitch=true`、`asrTestBtn=true`、代理台标加载 288×288、SSRF 返回 403；`dist/linux-unpacked/resources` 仅有 `app.asar` 与 `app.asar.unpacked`（无字幕模型）。
- macOS x64/arm64 zip：`unzip -tq` 无错误；Info.plist 均为 1.5.0；主程序为 `Mach-O 64-bit x86_64` / `arm64`；`app.asar` 含 `artwork-proxy.js`、`subtitle:test-asr`、`subtitleTestAsr`；zip 内无模型条目。

### 8.2 四平台产物（2026-12-25 构建）
- `TV-Atlas-1.5.0-win-x64.exe` 427,085,990 bytes SHA-256 `40F4F4D2B090908EEE18D08CE4641B7C6EEBCE70DDDF9AB752591004CCEE3F8A`（本机 electron-builder 26.18.0 / Electron 45.8.0，未签名）。
- `TV-Atlas-1.5.0-linux-x64.AppImage` 128,368,685 bytes SHA-256 `39D85426385E2D46F8DFF54B95E1EC08B2F2E3DDB2BF8CF79071E62875102A1E`（远端 192.168.0.50 Docker `node:20-slim` 构建；较 1.4.1 的 375MB 减少约 66%）。
- `TV-Atlas-1.5.0-mac-x64.zip` 123,649,128 bytes SHA-256 `7A5FA36616EE2FA281BEF6FDC68183E26240CDC571E64947FE8B53D713FC275C`；`TV-Atlas-1.5.0-mac-arm64.zip` 119,498,292 bytes SHA-256 `6A422A74F5F028ACEF44218365FD04ABC11A42CCD7CB39174D4A5F3D7062B1EA`（较 1.4.1 的 363/359MB 减少约 66–67%）。
- 本地与远端 SHA-256 一致；旧 `release-1.2.0`–`release-1.4.1` 全部保留。
- **GitHub 发布**：main 推送至提交 `8e741fc141ca26053f3720508f17ba90dc308192`（临时 deploy key 已删除，`DEPLOY_KEYS_REMAIN=0`）；创建 Release `v1.5.0`（release id `496753632`，tag 指向同一提交）；四平台资产上传均 HTTP 201 / `state=uploaded`，API digest 与本地 SHA-256 一致：Windows asset id `937524290`（427,085,990 bytes）、Linux `937533164`（128,368,685 bytes）、macOS x64 `937535221`（123,649,128 bytes）、macOS arm64 `937537494`（119,498,292 bytes）；发布页 <https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.5.0>。发布元数据已回填 HANDOFF/README/wiki 并二次提交推送。

## 9. 1.6.0 测试与发布记录（2026-12-25）

### 9.1 自动化与探针验证
- Windows Node 22：`npm run lint:syntax` 通过；`npm test` **90 pass / 0 fail**（原 86 + 新增 `tests/subtitle-platform.test.js` 4 条：`crossPlatformCapture` 默认 opt-in 与配置清洗、Windows-only 本地 ASR、Win32 始终可用、Linux/Darwin 需 opt-in 且配置外置 ASR 地址）。
- Linux（Docker `node:22-slim`）：`npm ci` 与 `npm run lint:syntax` 通过；`npm test` **89 pass / 0 fail / 1 skipped**（跳过 `Smart Turn v3.2 int8 ONNX loads and returns a probability in [0, 1]`，Linux 包/源码环境不带模型，符合预期）。
- Windows 源码 Electron 探针：`version=1.6.0`、`platform=win32`；主题预设 7 个含 `contrast:高对比`，切换后 `body.dataset.theme=contrast`、`--accent=#ffe14d`、`--bg=#000000`、`appearance.preset=contrast`，恢复默认回 `midnight`；字幕设置弹窗中 `#subtitleCrossPlatformFields.hidden=true`（Windows 正确隐藏）、checkbox 存在、`engine=auto`、无禁用选项、外置 ASR 字段初始隐藏、测试 ASR 按钮存在；帮助页 22 行包含 `TAB / SHIFT+TAB` 与 `CTRL+SHIFT+C`；`consoleErrors=[]`。
- Linux AppImage：`--appimage-extract` 后 `resources/` 仅 `app.asar`（约 1.7 MB）与 `app.asar.unpacked`（仅字幕 worker JS），未发现 `sensevoice` / `whisper` / `smart-turn` 模型文件；headless 探针：`version=1.6.0`、`platform=linux`；初始 `available=false`、`engine=external`、`externalOnly=true`、`captureExperimental=true`，错误提示引导勾选开关并配置外置 ASR，内置引擎错误为「仅 Windows 内置本地识别模型」；主题预设 7 个含 `contrast`，切换后 `--accent=#ffe14d`、`--bg=#000000`；字幕设置弹窗中跨平台字段可见、复选框默认未勾选、识别模式 `external`、`auto/realtime/accurate` 禁用、外置 ASR 区域可见、测试按钮存在；勾选开关并填写 `externalAsrUrl` 保存后 `available=true`、`ready=true`、`error=""`，重新打开设置复选框已勾选、状态显示「外置 ASR 就绪 · 实验性系统音频采集已开启」。
- macOS x64/arm64 zip：`Info.plist` 版本均为 `1.6.0`；zip 内无字幕模型条目；`app.asar`（1,722,511 bytes）检查通过：包含 `crossPlatformCapture`、`getSubtitleCaptureAvailability`、`isLocalAsrSupported`、`contrast` 主题 HTML/CSS、`PulseaudioLoopbackForScreenShare`、`ScreenCaptureKitAudio`。
- 未在真实 macOS 设备或带 PulseAudio/PipeWire loopback 的 Linux 桌面上实测采集，仅验证配置/状态/UI 与打包内容；系统音频采集链路保持“实验性”。

### 9.2 四平台候选包（2026-12-25 构建，未提交/未发布）
- `TV-Atlas-1.6.0-win-x64.exe` 427,088,250 bytes SHA-256 `010FB5A6DD645BFC98044273ACCD65FC6E0C5F5F73AD4DF923BFE447FB0238ED`（本机 electron-builder 26.18.0 / Electron 45.8.0，未签名）。
- `TV-Atlas-1.6.0-linux-x64.AppImage` 128,368,633 bytes SHA-256 `4CD83066A851550300DC9958442030E074709FA1B54AC0C61820A212E517C03D`（远端 192.168.0.50 Docker `node:22-slim` 构建，未签名）。
- `TV-Atlas-1.6.0-mac-x64.zip` 123,651,129 bytes SHA-256 `ACCBA79286B3D196625DFC64FE0A9A8F1D21027F48E169A02F9D48ADE9F1F369`；`TV-Atlas-1.6.0-mac-arm64.zip` 119,500,293 bytes SHA-256 `A520EFA7A69070E625E5FAABD6B5C0B08B06B7D3A9A898373FE538A30B8BCF13`（远端 Docker `node:22-slim` 构建，未签名）。
- 本地保留在 `release-1.6.0/`；旧 `release-1.2.0`–`release-1.5.0` 与旧 GitHub Release 全部保留。
- 状态：本地候选版等待用户验收；未 `git commit`、未推送 `main`、未创建 GitHub Release。

### 9.3 v1.7.0 验证与四平台候选包（2026-12-25，未提交/未发布）
- 单元测试：Windows Node 22 `npm test` **103 pass / 0 fail**（新增 `tests/v170-features.test.js` 13 条）；`npm run lint:syntax` 覆盖 6 个新增模块并通过。
- Linux（Docker `node:22-slim`）：`npm test` **102 pass / 0 fail / 1 skipped**；AppImage 构建通过。
- Windows 源码与 `dist/win-unpacked` 打包版 Electron 探针：`version=1.7.0`；自定义源弹窗可开、粘贴 M3U 导入 1 个 `tvgId=demo1` 频道并渲染到列表；EPG 显示「当前 10:26–11:06 午间新闻 · 下一 11:06 下一档节目」；`https://example.com/` 拨测 HTTP 206（约 1s），`http://127.0.0.1:8080/private` 被拒绝（「不允许探测本机或内网地址」）；字幕设置 10 个目标语言、切到日本語并保存/重开一致、TTS 开关与音色（ja-JP-NanamiNeural）生效；历史编辑器可开合；`tts:voices('ja')` 返回 2 个音色；真实 Edge TTS 试听成功 22,032 bytes 并写入缓存（第一次试听曾遇一次瞬时 1006，第二次成功）；页面 `exceptions=[]`。
- Linux AppImage：`app.asar` 含 `tts-engine.js`、`tts-cache-store.js`、`stream-probe.js`、`renderer/library-tools.js`、`renderer/tts-player.js`、`renderer/tv-utils.js`；无 `sensevoice`/`whisper`/`smart-turn` 模型目录（仅 2 个字幕 worker JS）；headless 探针 `version=1.7.0`、`platform=linux`、自定义 M3U 导入 1 频道、EPG 行显示当前节目、本机拨测被拒绝、10 个目标语言、TTS 字段可见、跨平台实验采集字段可见。
- macOS：两个 zip 内 `Info.plist` 均为 `1.7.0`；`app.asar` 版本 1.7.0、文件数 772，包含两个 renderer 新模块与 6 个新增文件、`ws` 依赖；无字幕模型条目。
- 四平台产物（本地 `release-1.7.0/`，旧 `release-1.2.0`–`release-1.6.0` 全部保留）：
  - `TV-Atlas-1.7.0-win-x64.exe` 427,158,785 bytes SHA-256 `CF02F72FE8DE64ACE0D7A3A02A4279B29D4E7A52567D9531F2BF7E38DBEC3253`
  - `TV-Atlas-1.7.0-linux-x64.AppImage` 128,442,463 bytes SHA-256 `237182C45E07C1DA369E920D235825DC10334688813B024EF2EE1CD44BC4E11C`
  - `TV-Atlas-1.7.0-mac-x64.zip` 123,724,095 bytes SHA-256 `C40BD715FA6AD889F90B89CB52E1FE3420AC4413A713760A66CF64887D72BE01`
  - `TV-Atlas-1.7.0-mac-arm64.zip` 119,573,259 bytes SHA-256 `D0841FF7E2233493E0673B7775AEF984633097EFD917F264F48DA90509F0F72E`
- 状态：本地候选版，等待验收；未 `git commit`、未推送、未创建 GitHub Release。

### 9.4 v1.7.1 验证与四平台候选包（2026-12-25，未提交/未发布）
- 单测：Windows Node 22 `npm test` **107 pass / 0 fail**（新增 `tests/v171-features.test.js` 4 条）；`npm run lint:syntax` 通过。
- Linux（Docker `node:22-slim`，构建前已按约定 `docker image prune -f` / `docker builder prune -f`，回收 0B）：`npm test` **106 pass / 0 fail / 1 skipped**；AppImage 构建通过；`app.asar` 1.7.1 / 772 文件，含 1.7.1 新字段（pipTtsBtn、volumeZeroBtn、subtitleOriginalZeroBtn、collapseRepeatedSpeech、subtitleTtsGateOpen、subtitleTtsProvider）与 `ws`，无模型。
- Windows 源码与打包版 Electron 探针：`version=1.7.1`；播报按钮在字幕关/翻译关时 disabled，二者同时开启后可点且切换 `播报 开/关`、`ttsState.enabled` 随动；关闭翻译或字幕自动关闭播报并落盘 `ttsEnabled=false`；设置弹窗引擎选项 edge/system、系统语音 3 个中文音色（Huihui/Kangkang/Yaoyao）、试听成功（Huihui，4.8s 播完示例句）、原声滑块 35%→0%（state.volume=0、标题栏 0 按钮高亮）→65%、保存后 provider=system/ttsEnabled=true，`exceptions=[]`。截图 `verify-1.7.1-tts-settings.png`、`verify-1.7.1-pip-tts-on.png` 目视正常。
- macOS：两个 zip 的 `Info.plist` 均为 `1.7.1`；`app.asar` 版本 1.7.1 / 772 文件，含上述字段与模块，无字幕模型。
- 四平台产物（`release-1.7.1/`，旧 `release-1.2.0`–`release-1.7.0` 保留）：
  - `TV-Atlas-1.7.1-win-x64.exe` 427,164,264 bytes `0654898EFE473934EBF46A5078EBBC1357616F5CD3AFE7A40EA37BCE161FD25B`
  - `TV-Atlas-1.7.1-linux-x64.AppImage` 128,446,601 bytes `859A421EF0E00BAE5978609959F6C0460D1173503F20DE8809E8A9D5A5F76E66`
  - `TV-Atlas-1.7.1-mac-x64.zip` 123,729,234 bytes `EB2BAAEA37F62BAAF0ACA0172CA99BC078DAE5C8B5E9DE369D168CDB2F97D059`
  - `TV-Atlas-1.7.1-mac-arm64.zip` 119,578,398 bytes `E1B33B2D3CB433C10CF6F12CA5BC45BF8718D4591F8F6E125A6021BDACC58CC9`
- 状态：本地候选，未 `git commit` / 未推送 / 未创建 GitHub Release。

### 9.5 v1.7.2 验证与四平台候选包（2026-12-25，未提交/未发布）
- 单测：Windows Node 22 `npm test` **108 pass / 0 fail**（`tests/v171-features.test.js` 新增 1 条 Whisper zh 误判交叉回退测试）；`npm run lint:syntax` 通过。
- 真实音频：Electron 中启动 SenseVoice worker 解码 `test_wavs_ja.wav` 返回 `language=ja`、文本「うちの中学は弁当制で…」；Whisper 对同一清晰样本返回 `ja`（confidence 6.98）。用户现场日志 12:52:33/12:52:38 两条 `lang=zh`（6/12 字）与截图两行完全对应，翻译缓存无新增，确认根因为 Whisper 日语误判 + 会话语言锁定 + 直通 + 去重。
- Linux（Docker `node:22-slim`，构建前已执行 `docker image prune -f` / `docker builder prune -f`，无新增悬空镜像）：`npm test` **107 pass / 0 fail / 1 skipped**；AppImage 构建通过；`app.asar` 含 `shouldUseSenseLanguageFallback`、无模型目录。
- Windows 源码与打包版 Electron 探针：`version=1.7.2`、`failures=[]`、`exceptions=[]`，1.7.1 门控/原声归零/系统 TTS 全部回归通过。
- macOS：x64/arm64 zip `Info.plist=1.7.2`，`app.asar` 含 `shouldUseSenseLanguageFallback`、无模型目录。
- 四平台产物（`release-1.7.2/`，旧 `release-1.2.0`–`release-1.7.1` 保留）：
  - `TV-Atlas-1.7.2-win-x64.exe` 427,164,847 bytes `86399AC9F8DD792AC89D2C00479D7E3B7785D3F309C36B5A562AF724AFABA1AF`
  - `TV-Atlas-1.7.2-linux-x64.AppImage` 128,446,585 bytes `719C2EF2C0E004BFE96BC165626CB4A64530C1F75B9861C8B4F2E846ABC38501`
  - `TV-Atlas-1.7.2-mac-x64.zip` 123,729,798 bytes `1064796EF7367DB366BB71B60F5781B9AA04BF5A85DD747507433A0120FB1D00`
  - `TV-Atlas-1.7.2-mac-arm64.zip` 119,578,962 bytes `FC31D190505BCA4500F09BB61997B074D686BC5B9AD1106331410214FC8F0321`
- 状态：本地候选，未 `git commit` / 未推送 / 未创建 GitHub Release。

### 9.6 v1.8.0 验证与四平台候选包（2026-12-26，未提交/未发布）
- 单测：Windows Node 22 `npm run lint:syntax` 通过，`npm test` **116 pass / 0 fail**（新增 `tests/v180-features.test.js` 8 条）；`npm audit --omit=dev --registry=https://registry.npmjs.org` 为 0 vulnerabilities（此前 3 high）。
- Electron 探针：`node tools/electron-smoke.js` 对源码与 `dist/win-unpacked/TV Atlas.exe`（`SMOKE_EXE`）均返回 `ok:true`、`failures:[]`、`exceptions:[]`，`countries=177`、`worldCountries=177`、`sourceHealthModule=object`、`uiScale=1`、EPG 刷新/健康重置/搜索 aria-label/列表 `tabindex="0"` 均通过。
- UI 探针：自定义源弹窗健康/EPG 状态、1 条冷却源模拟、重置归零、立即刷新提示、主题界面字号 130% 生效并落盘（`--ui-scale=1.3`、地图提示 `11px→14.3px`）；`exceptions=[]`；截图 `verify-1.8.0-custom-source.png`、`verify-1.8.0-theme-scale.png` 目视正常（主题弹窗横向滚动条已修复）。
- Linux Docker（`node:22-slim`，新建 `/tmp/tv120-build/proj-1.8.0`，`npm ci --ignore-scripts`）：`lint:syntax` 通过；`npm test` **115 pass / 0 fail / 1 skipped**；AppImage 与 macOS x64/arm64 zip 构建成功。
- Linux/macOS 产物核验：三份 `app.asar` 均 815 files，含 `source-health.js`、`countries-world.json`，无字幕模型、无 `tools/electron-smoke.js`；macOS 两 zip `unzip -tq` 无错误、`Info.plist` 版本均为 `1.8.0`；SHA-256 与远端构建一致。
- 构建镜像说明：远端 `/tmp/tv120-build` 已不存在，无 TV Atlas 旧 Docker 镜像；发现既有 `gitea/gitea`、`pgvector/pgvector` 悬空镜像，不属于本项目，未执行全局 prune（待用户决定）。
- 四平台产物（`release-1.8.0/`，旧 `release-1.2.0`–`release-1.7.2` 保留）：
  - `TV-Atlas-1.8.0-win-x64.exe` 427,725,316 bytes `106B8C0436FF4242B504E8A96D1BDA824B7CFA6644836C5A8DBFDBD3385D88FC`
  - `TV-Atlas-1.8.0-linux-x64.AppImage` 145,379,945 bytes `39ACA8F6E71BBD6006AE5EBBCDB6B61264C82277358CA1D3AA3EB22148905071`
  - `TV-Atlas-1.8.0-mac-x64.zip` 139,910,123 bytes `0FD1C2FC4678D1F80A215EB6FFD2D6E2D101BE451892C9AD4224896FE9EFCDBC`
  - `TV-Atlas-1.8.0-mac-arm64.zip` 135,759,287 bytes `366FCF1B688FBFF5D2847CC540446C06D219F1C05CC804443A718FB6EDD450B2`
- 状态：本地候选，未 `git commit` / 未推送 / 未创建 GitHub Release；Linux/macOS 真实桌面音频采集与 TTS 未在本轮真机验收。
### 9.7 v1.9.0 验证与四平台发布（2026-12-27 构建，2026-12-28 发布）
- 单测：Windows Node 22 `npm run lint:syntax` 通过，`npm test` **122 pass / 0 fail**（新增 `tests/v190-features.test.js` 6 条）；`npm audit --omit=dev --registry=https://registry.npmjs.org` 为 0 vulnerabilities。
- Electron 探针：`node tools/electron-smoke.js` 对源码与 `dist/win-unpacked/TV Atlas.exe`（`SMOKE_EXE`）均返回 `ok:true`、`failures:[]`、`exceptions:[]`，`copyDiagBtn=true`、`urlSafetyModule=object`、`urlSafetyApi=function`；1.8.0 的 177/177 地图、源健康度、字号、EPG 刷新、健康重置、搜索与列表可访问性回归均通过。
- UI 探针（`probe-1.9.0-ui.js`）：自定义源弹窗显示脱敏提示与诊断按钮；导入带 `user:pass` 来源标签与 `?token=secret` 的频道后，状态行显示 `已导入 1 个电视频道 · https://example.com/list.m3u?…`，`customState()` 中频道 URL/台标均为 `?…`，诊断 JSON 与状态文本均无 `secret` / `user:pass`；`version=1.9.0`、`exceptions=[]`、`leak=false`；截图 `verify-1.9.0-custom-source.png` 目视确认布局正常。
- Linux Docker（复用既有 `node:22-slim` 镜像，新建 `/tmp/tv120-build/proj-1.9.0`，`npm ci --ignore-scripts`）：`lint:syntax` 通过；`npm test` **121 pass / 0 fail / 1 skipped**；AppImage 与 macOS x64/arm64 zip 构建成功。
- Linux/macOS 产物核验：三份 `app.asar` 均 **817 files**、`package.json` 版本 `1.9.0`，含 `network-guard.js`、`renderer/url-safety.js`、`renderer/source-health.js`、`countries-world.json`，无字幕模型、无 `tools/electron-smoke.js`；macOS 两 zip `unzip -tq` 无错误、`Info.plist` 版本均为 `1.9.0`；SHA-256 与远端构建一致。
- 构建环境说明：复用远端既有 `node:22-slim` 镜像，未删除旧镜像/目录、未新增悬空镜像、未执行全局 prune；`/tmp/tv120-build/proj-1.8.0`、`proj-1.9.0`、v1.9 源码包/脚本及既有 `gitea`/`pgvector` 悬空镜像保留，清理待用户确认。
- 四平台产物（`release-1.9.0/`，旧 `release-1.2.0`–`release-1.8.0` 保留）：
  - `TV-Atlas-1.9.0-win-x64.exe` 427,730,190 bytes `8661DEC4DD5F65E056E55BDA01FD4AAA27893FBA2E7F85559014D4BE3EB01E4B`
  - `TV-Atlas-1.9.0-linux-x64.AppImage` 145,384,042 bytes `AD9CD9FFB4E3665F18C8EC9730C0C5DE2C0AEB71907B6292F28936CFFA2C6EA7`
  - `TV-Atlas-1.9.0-mac-x64.zip` 139,915,181 bytes `BFA65933DD9E72DC9FA246E10F9D7B72DACF46690ECAE69D0EC065BDC5DA161B`
  - `TV-Atlas-1.9.0-mac-arm64.zip` 135,764,345 bytes `D1EC6EC90FFAFC1079A993AEA82873E3013A2A6998E9D932EBF111CFE88FC8AC`
- 发布：GitHub Release `v1.9.0` 已发布（release id `500203128`，tag 指向提交 `9cd186fe3ea609593ef1eeedfd8e33d8578619e7`，发布时间 `2026-12-28T01:16:45Z`）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows asset id `955437263`、Linux `955443259`、macOS x64 `955445786`、macOS arm64 `955448104`；发布页 <https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.9.0>；旧 Release 与旧产物全部保留。
- 限制：Linux/macOS 真实桌面音频采集、TTS 流式与延迟基准未在本轮真机验收；后续 TODO 见 HANDOFF。

### 9.8 v1.10.0 验证与四平台候选包（2026-12-28，已推送 main，未发布）
- 单测：Windows Node 22 `npm run lint:syntax` 通过，`npm test` **130 pass / 0 fail**（新增 `tests/v1100-features.test.js` 8 条；`tests/radio-core.test.js` 增补 mirrors 断言）；`npm audit --omit=dev --registry=https://registry.npmjs.org` 为 0 vulnerabilities。
- Electron 探针：`tools/electron-smoke.js` 对源码与 `dist/win-unpacked/TV Atlas.exe`（`SMOKE_EXE`）均 `ok:true`、`failures:[]`、`exceptions:[]`，`asrDiagBtn=true`、`asrDiagApi=function`、`stationSourcesApi=function`、`regionalHealthApi=function`；`tools/verify-package.js` 通过（version 1.10.0、688 files、2,212,638 bytes、无模型）。
- Linux Docker（复用既有 `node:22-slim` 镜像，`/tmp/tv120-build/proj-1.10.0`，`npm ci --ignore-scripts`）：`lint:syntax` 通过；`npm test` **129 pass / 0 fail / 1 skipped**；AppImage 与 macOS x64/arm64 zip 构建成功。首次 AppImage 因 GitHub 下载 `7zip-linux-x64.tar.gz` 超时停滞（0 字节），改用 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/` 后完成；未删旧镜像/目录，未全局 prune。
- Linux/macOS 产物核验：三份 `app.asar` 均 **817 files**、内嵌版本 `1.10.0`，含 `network-guard.js`、`renderer/url-safety.js`、`renderer/source-health.js`、`renderer/tv-utils.js`、`renderer/web-bridge.js`、`renderer/assets/countries-world.json`，`modelEntries=0`、无 `tools/electron-smoke.js`；macOS 两 zip `unzip -tq` 无错误、`Info.plist=1.10.0`；本地下载后 SHA-256 与远端一致。
- 四平台产物（`release-1.10.0/`，旧 `release-1.2.0`–`release-1.9.0` 保留）：
  - `TV-Atlas-1.10.0-win-x64.exe` 427,737,189 bytes `1A533EA6E235119320874A1B6B73E209AF8CFEE14EC94E3E7BC0F4F3DCB69B4C`
  - `TV-Atlas-1.10.0-linux-x64.AppImage` 145,392,293 bytes `4FA4E063474A288CD38D5356E5EECB5E64E153A83E2B95A252136C64D4C398BB`
  - `TV-Atlas-1.10.0-mac-x64.zip` 139,922,109 bytes `5D206DA0AF06B99C332FB77463A7B6B8EACC204C9DA375942649EB70AB8651C5`
  - `TV-Atlas-1.10.0-mac-arm64.zip` 135,771,273 bytes `1B745B9FFEDA2A4666F1844D16D2A71AE9D3BD14854FFEB5F746453B5A3E07B3`
- GitHub Actions 首跑：push `2246581` 触发 CI run `52206379784`，全部 5 个 job success（Dependency audit、Ubuntu/Windows/macOS Test、Windows Package + asar smoke）。
- 发布：源码与文档已提交并推送 GitHub `main`（`2246581`，随后文档状态更新 `2dabfa6`），尚未创建 tag / Release；后续如需发布按 §4 流程打 tag 并上传四平台资产。

### 9.9 v1.11.0 字幕样式与实时预览验证及四平台发布（2026-12-28）
- 功能：字幕设置新增内置字幕字号（12–32px）、背景不透明度（0–90%）、描边（0–4px，0.5 步进）、最多行数（1–3 行）、实时预览与恢复默认；`subtitle.js` 配置清洗与旧配置回退；新增 UMD 共享模块 `renderer/subtitle-style.js`；`renderer/app.js` 回填/预览/保存/事件应用；`renderer/styles.css` 内置字幕与 expanded 样式变量；`main.js`/`renderer/overlay.html`/`renderer/overlay.js` 悬浮窗同步描边与行数。
- 单测：Windows Node 22 `npm run lint:syntax` 通过，`npm test` **136 pass / 0 fail**（新增 `tests/v1110-features.test.js` 6 条）；`npm audit --omit=dev --registry=https://registry.npmjs.org` 为 0 vulnerabilities。
- Electron 探针：`tools/electron-smoke.js` 对源码与 `dist/win-unpacked/TV Atlas.exe`（`SMOKE_EXE`）均 `ok:true`、`failures:[]`、`exceptions:[]`，新增 `subtitleStyleModule=object`、`subtitleStyleApi=function`、`subtitleStylePreview=true`、`subtitleStyleControls=true`；`tools/verify-package.js` 通过（version 1.11.0、689 files、2,230,030 bytes、无模型）。
- UI 探针（`probe-1.11.0-ui.js`，CDP + 临时 profile）：初次打开值 15/0/0/2；调 24px/40%/2px/3 行后预览 `computedFont=24px`、`computedBodyBg=rgba(0, 0, 0, 0.4)`、`computedStroke=2px`、`computedClamp=3`；切悬浮窗 + 30px + 70% + 取消原文后 `overlayClass=true`、背景 `rgba(8, 10, 16, 0.55)`、原文隐藏；重置回 15/0/0/2；保存 20px/30%/1.5px/3 行后关闭重开回填正确、`#subtitleOverlay` 实时变量 `20px/0.3/1.5px/3/184px`；`ok:true`、`exceptions:[]`；截图 `verify-1.11.0-subtitle-style.png` 目视确认布局与预览正常、选项文案不截断。
- Linux Docker（复用既有 `node:22-slim` 镜像，`/tmp/tv120-build/proj-1.11.0`，`npm ci --ignore-scripts`）：`lint:syntax` 通过；`npm test` **135 pass / 0 fail / 1 skipped**；AppImage 与 macOS x64/arm64 zip 构建成功；使用 `ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/`；未删旧镜像/目录，未全局 prune。
- Linux/macOS 产物核验：三份 `app.asar` 均 **818 files**、内嵌版本 `1.11.0`，含 `network-guard.js`、`renderer/url-safety.js`、`renderer/source-health.js`、`renderer/tv-utils.js`、`renderer/web-bridge.js`、`renderer/subtitle-style.js`、`renderer/assets/countries-world.json`，`modelEntries=0`、无 `tools/electron-smoke.js`；macOS 两 zip `unzip -tq` 无错误、`Info.plist=1.11.0`；本地下载后 SHA-256 与远端 `sha256sum` 一致。
- 四平台产物（`release-1.11.0/`，旧 `release-1.2.0`–`release-1.10.0` 保留）：
  - `TV-Atlas-1.11.0-win-x64.exe` 427,740,514 bytes `9C266073B1C76D41233B448D27DABECD975251C0B8FB8185DD48F26BE3C11B1E`
  - `TV-Atlas-1.11.0-linux-x64.AppImage` 145,396,317 bytes `85F4CF3A53C98CEACA3DFE1AE647A461B89A0F67256173E3F4B0AFD786F1639E`
  - `TV-Atlas-1.11.0-mac-x64.zip` 139,925,429 bytes `9F50D4E575FCB1A0E8FFB3AE39941A89A65F5EC75D0A1B473EE3A0CBDB15BFCA`
  - `TV-Atlas-1.11.0-mac-arm64.zip` 135,774,593 bytes `B1F95CA2B443555678AFE0D82B1AE65BD24E685BE50D1416A24A4AEB3EA0579C`
- 发布：GitHub Release `v1.11.0` 已发布（release id `500254240`，tag 指向提交 `c3138f9fba866f46f85bfa75d51f000cb34358da`，发布时间 `2026-12-28T02:23:51Z`）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows asset id `955717390`、Linux `955727222`、macOS x64 `955730405`、macOS arm64 `955733100`；发布页 <https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.11.0>；旧 Release 与旧产物全部保留。
- GitHub Actions：CI run `52209106154`（head `c3138f9`）5/5 jobs success（Dependency audit、Ubuntu/Windows/macOS Test、Windows Package + asar smoke）。
- 限制：Linux/macOS 实时字幕仍为实验性外置 ASR；真实桌面音频采集、按需字幕模型下载/删除、TTS 流式首包与延迟基准未在本轮真机验收；后续 TODO 见 HANDOFF。

### 9.10 v1.12.0 渲染器拆分、内置 ASR 自检与 SSRF 加固验证及四平台发布（2026-12-29）
- 功能：`renderer/app.js` 拆分——新增 `renderer/subtitle-diagnostics.js`（脱敏诊断与缓存统计）、`renderer/custom-source.js`（自定义 M3U/XMLTV EPG/流拨测控制器）、`renderer/view-helpers.js`（视图辅助），`app.js` 从 5,159 行/223,877B 降至 4,473 行/199,249B；`subtitle.js` 新增 Windows 内置 ASR 自检（SenseVoice/Whisper 独立 worker 探测 + Smart Turn 端点探测、模型文件报告、错误分类与并发保护），`main.js`/`preload.js` 新增 IPC `subtitle:test-builtin-asr`，字幕设置新增共享 ASR 工具行、「内置 ASR 自检」与「复制 ASR 诊断」；`network-guard.js` 统一共享 IPv4/IPv6 公网判定并收严 IPv6（仅 `2000::/3`，封禁映射/6to4/NAT64/Teredo/文档/ULA/link-local 等），`stream-probe.js` 归一化尾点主机名并拒绝本地后缀，`artwork-proxy.js` 改用共享判定并增加测试注入 `requestImpl`。
- 单测：Windows Node 22 `npm run lint:syntax` 通过，`npm test` **151 pass / 0 fail / 0 skipped**（新增 `tests/v1120-security.test.js` 8 条与 `tests/v1120-features.test.js` 7 条）；`npm audit --omit=dev --registry=https://registry.npmjs.org` 为 0 vulnerabilities。
- Electron 探针：`tools/electron-smoke.js` 对源码与 `dist\win-unpacked\TV Atlas.exe`（`SMOKE_EXE`）均 `ok:true`、`failures:[]`、`exceptions:[]`，新增 `subtitleDiagnosticsModule/Api`、`customSourceModule/Api`、`viewHelpersModule/Api`、`builtinAsrBtn`、`customSourceBtn` 检查；`tools/verify-package.js` 通过（version 1.12.0、692 files、2,260,916 bytes、无模型）。
- 真实模型自检：Windows 源码 Node 调用引擎 `ok:true, passed:3, total:3, ms:6197`（SenseVoice 2255ms/解码 65ms、Whisper 3769ms/解码 1913ms、Smart Turn 167ms/概率 0.0715），模型文件报告全部 ok。
- UI 探针（`probe-1.12.0-ui.js`，CDP + 临时 profile）：三模块加载均 true；字幕弹窗工具行、内置自检按钮与复制诊断按钮可见；点击自检后 3/3 通过，DOM 摘要「内置 ASR 自检通过（3/3） · 4951ms · SenseVoice 通过 1824ms/57ms · Whisper 通过 3043ms/1644ms · Smart Turn 通过 79ms（0.07）」；诊断 `builtinOk:true`、`hasStatus:true`、`leaksPath:false`、`leaksAbsolute:false`；复制状态显示已复制且不含凭据；自定义源弹窗可打开、健康度「正常（暂无失败记录）」、`window.__tvAtlas.diagnostics` 为 function；`ok:true`、`exceptions:[]`；截图 `verify-1.12.0-subtitle-asr-tools.png` 目视布局正常。
- Linux Docker（`node:22-slim`，`/tmp/tv120-build/proj-1.12.0`，`npm ci --ignore-scripts`）：`lint:syntax` 通过；`npm test` **150 pass / 0 fail / 1 skipped**；AppImage 与 macOS x64/arm64 zip 构建成功；三份 `app.asar` 均 **821 files**、内嵌版本 `1.12.0`、`plistVersion=1.12.0`（macOS 两包）、`hasNetworkGuard/UrlSafety/SourceHealth/CountriesWorld/TvUtils/WebBridge/SubtitleStyle/SubtitleDiagnostics/CustomSource/ViewHelpers` 全 true、`hasSmokeProbe:false`、`modelEntries:0`；macOS 两 zip `unzip -tq` 无错误；本地下载后 SHA-256 与远端 `sha256sum` 一致。
- 远端清理：已按清单删除 50 主机旧基础镜像 `node:20-slim`（ID `9da6b4e352d0`，约 200MB，无容器使用）与 `/tmp/tv120-build/` 下 `proj-1.8.0`–`proj-1.11.0` 及对应旧源码包/脚本/日志/asar 校验文件；保留 `node:22-slim`、`proj-1.12.0`、v1.12.0 源码包/脚本/日志/校验 JSON 与其他项目全部镜像；未执行全局 prune；根分区已用 31G→24G、可用 29G→36G。
- 四平台产物（`release-1.12.0/`，旧 `release-1.2.0`–`release-1.11.0` 保留）：
  - `TV-Atlas-1.12.0-win-x64.exe` 427,748,938 bytes `7C2DCEB7A6478532E8D49F5D343E1D2CEC52493CE8F0CE7EBFA071F96A5364E8`
  - `TV-Atlas-1.12.0-linux-x64.AppImage` 145,404,655 bytes `68DA915C1BB0215BE2AFA6C92CA6A1AAC03555065FC6287A820E654501605947`
  - `TV-Atlas-1.12.0-mac-x64.zip` 139,934,056 bytes `7FBF130E018EF30EAC0E27CCB14FD265DCA09589E4CEB472109B079A780FC46A`
  - `TV-Atlas-1.12.0-mac-arm64.zip` 135,783,220 bytes `60163078D32323633D95C2131DB7B42BAEC155E1D269338CEE13CC31CE9F0509`
- 发布：源码提交 `7dd7226b153ad68d62af717c5b3fd7fc5ed9e6af` 已推送 `main`；GitHub Release `v1.12.0` 已发布（release id `501771017`，发布时间 `2026-12-29T02:36:26Z`）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows asset id `962312018`、Linux `962308872`、macOS x64 `962305520`、macOS arm64 `962301841`；发布页 <https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.12.0>；GitHub Actions CI run `52434123889`（head `7dd7226`）5/5 jobs success；旧 Release 与旧产物全部保留。

### 9.11 v1.13.0 CI 跨平台打包校验、播放器/字幕设置拆分、直连代理重试与四平台发布（2026-12-31）
- 功能：`.github/workflows/ci.yml` 新增 `package-unix` 矩阵（Ubuntu `--linux --dir --x64` / macOS `--mac --dir`，构建后 `verify-package.js` + `SMOKE_EXE` 打包版 Electron smoke），`tools/verify-package.js` 新增跨平台 `resolveAsarPath()` 与两个新模块必需条目；`renderer/app.js` 拆出 `renderer/playback-controller.js`（播放控制器/镜像故障切换/YouTube/健康记录/脱敏 trace）与 `renderer/subtitle-settings.js`（字幕弹窗、样式预览、TTS、历史编辑、内置/外置 ASR 测试与诊断复制），从 4,473 行/199,249B 降至 3,469 行/143,780B；`renderer/url-safety.js` 新增 `isLikelyPublicStreamUrl`，非 HLS 非电台公网直连失败后经同源 `/stream` 重试一次再切线路；频道右键菜单「复制频道地址（已脱敏）」+ Escape/外部点击关闭 + `ContextMenu`/`Shift+F10`；`tools/electron-smoke.js` 用 CDP `Fetch.enable` 本地 mock HLS/direct E2E 验证故障切换与代理重试；`package.json` `tar` override 升至 `^8.2.3`。
- 单测：Windows Node 22 `lint:syntax` 通过、`npm test` **160 pass / 0 fail / 0 skipped**（新增 `tests/v1130-features.test.js` 9 条）、`npm audit --omit=dev` 0 vulnerabilities；源码与 Windows 打包版 smoke 均 `ok:true`、`failures:[]`、`exceptions:[]`（`playbackControllerModule/Api`、`subtitleSettingsModule/Api`、右键菜单检查；mock 请求顺序 `mock-hls-1(relay) → mock-hls-2(relay) → mock-direct(direct) → mock-direct(relay)`）；`verify-package.js` 通过（1.13.0、694 files、2,285,426 bytes、无模型）。
- UI 探针（`probe-1.13.0-ui.js`，CDP + 临时 profile）：模块加载、字幕弹窗打开/取消、inline→overlay 切换、字号 15→22、右键菜单打开/Escape 关闭、点击复制后按钮变「已复制脱敏地址」；`ok:true`、`exceptions:[]`；首次冷启动 350ms 复制文案偶发未更新，复测通过。
- Linux Docker（`node:22-slim`，`/tmp/tv130-build/proj-1.13.0`，`npm ci --ignore-scripts`）：`lint:syntax` 通过；`npm test` **159 pass / 0 fail / 1 skipped**（共 160 条）；AppImage 与 macOS x64/arm64 zip 构建成功；三份 `app.asar` `verify-package.js` 均 `ok:true`（1.13.0、695 files、2,284,858 bytes、无模型）；详细核验 823 entries、`Info.plist=1.13.0`、含 `playback-controller.js`/`subtitle-settings.js`、`hasSmokeProbe:false`、`modelEntries:0`；macOS 两 zip `unzip -tq` 无错误；四平台本地下载 SHA-256 与远端一致。
- 四平台产物（`release-1.13.0/`，旧 `release-1.2.0`–`release-1.12.0` 保留）：
  - `TV-Atlas-1.13.0-win-x64.exe` 427,757,872 bytes `70DF2FA15D1140F063C604B6D14863CA53AB05EBE812F4CBF29FC53F12784F96`
  - `TV-Atlas-1.13.0-linux-x64.AppImage` 145,412,703 bytes `8719FDC73E411567AC3BA4FEB6391DE47C70777205AE15BF325B71C9F580EBDC`
  - `TV-Atlas-1.13.0-mac-x64.zip` 139,940,252 bytes `3FE56D9F35613B89F178EE20F644798EBE27FC6ED192B1C319F44779F8302458`
  - `TV-Atlas-1.13.0-mac-arm64.zip` 135,789,416 bytes `89D76D482E71D3B5DDD28699B1C346D7B353727A832A725623FA60EADB52C6B9`
- 发布：源码提交 `19e434b4c8ddb542de551fe1b97874d6d918acfe` 已推送 `main`；GitHub Release `v1.13.0` 已发布（release id `504741103`，发布时间 `2026-12-31T01:07:01Z`）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows asset id `975126234`、Linux `975134765`、macOS x64 `975137601`、macOS arm64 `975139891`；发布页 <https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.13.0>；GitHub Actions CI run `52875915799`（head `19e434b`）7/7 jobs success（Dependency audit、Ubuntu/Windows/macOS Test、Windows Package + asar smoke、Linux/macOS Package + asar smoke）；旧 Release 与旧产物全部保留。
- 构建环境与保留：复用 50 主机既有 `node:22-slim` 镜像；本轮未删除旧构建目录/旧镜像（`/tmp/tv120-build` 等保留待确认），未执行全局 prune。

### 9.12 v1.14.0 外置 ASR 验收 CLI、多线路测速优选、Radio Browser 契约守卫与四平台发布（2027-01-01）
- 功能：新增 `tools/asr-connection-check.js` 与 `npm run asr:check`（复用 `testExternalAsr`，脱敏输出 endpoint/耗时/HTTP 状态/错误分类，不泄露 API Key 与原始 URL/响应正文）；新增 `renderer/source-quality.js`（延迟/重定向 0–100 分、等级、地区受限与固定错误分类、最多 8 线路排序、会话摘要最多 200 条）与 `renderer/row-actions.js`（右键菜单复制脱敏地址 + 多线路并发测速、最佳线路自动选择 1.8s 关闭、全失败保留当前线路、单线路隐藏测速）；`renderer/playback-controller.js` 新增 `normalizeSourceOrder` 保证从优选线路起遍历全部线路且不重复；新增 `server/radio-api.js` 统一 Radio Browser 路径与布尔参数；`renderer/app.js` 3,469→3,421 行（143,780→141,564B），`index.html`/`styles.css`/`view-helpers.js` 同步更新。
- 单测：Windows Node 22 `lint:syntax` 通过、`npm test` **170 pass / 0 fail / 0 skipped**（新增 `tests/v1140-features.test.js` 10 条：ASR mock 200/401/缺配置与密钥不泄露、评分/排序/脱敏缓存、`normalizeSourceOrder` 与故障切换顺序、Radio Browser 路径与标签搜索参数、静态架构/版本/打包条目检查）、`npm audit --omit=dev` 0 vulnerabilities；源码与 Windows 打包版 smoke 均 `ok:true`、`failures:[]`、`exceptions:[]`（`sourceQualityModule`/`sourceQualityScore:100`/`rowSpeedTestBtn`/调试 API；mock 请求顺序保持 `mock-hls-1(relay) → mock-hls-2(relay) → mock-direct(direct) → mock-direct(relay)`）；`verify-package.js` 通过（1.14.0、697 files、2,308,336 bytes、无模型）。
- UI 探针（`probe-1.14.0-ui.js`，CDP + 临时 profile）：`ok:true`、`exceptions:[]`；验证新模块加载、右键菜单打开、测速按钮文案/可用、Escape 关闭后重开、复制变「已复制脱敏地址」、单线路隐藏测速、评分 100、双线路 mock `bestIndex=1/okCount=1/rankedIndexes=[1,0]`；修复探针两处脚本问题（Escape 后虚拟列表重建需重查 row；`ok` 汇总误读 `result.imported` 应为 `result.context.imported`）；截图 `verify-1.14.0-ui.png` 目视正常。
- Linux Docker（`node:22-slim`，`/tmp/tv140-build/proj-1.14.0`，`npm ci --ignore-scripts`）：`lint:syntax` 通过；`npm test` **169 pass / 0 fail / 1 skipped**（共 170 条）；AppImage 与 macOS x64/arm64 zip 构建成功；三份 `app.asar` `verify-package.js` 均 `ok:true`（1.14.0、698 files、2,307,768 bytes、无模型）；详细核验 826 entries、`Info.plist=1.14.0`、含 `renderer/source-quality.js`/`renderer/row-actions.js`/`server/radio-api.js`、`hasSmokeProbe:false`、`modelEntries:0`；macOS 两 zip `unzip -tq` 无错误；四平台本地 SHA-256 与远端一致。
- 四平台产物（`release-1.14.0/`，旧 `release-1.2.0`–`release-1.13.0` 保留）：
  - `TV-Atlas-1.14.0-win-x64.exe` 427,763,747 bytes `045122357901E075D422EEC3FC6068097FCC87DC7EE7D6AB1091F11B6F25E301`
  - `TV-Atlas-1.14.0-linux-x64.AppImage` 145,416,913 bytes `1321BC95514916AD7FAB794D5B1FB4B19A0BBCDBB9DAD272D87ACB7C645593B9`
  - `TV-Atlas-1.14.0-mac-x64.zip` 139,945,352 bytes `2C3C4AE93BEBBD7557D47BC0776AAE4805DE27BFDDB8981B2C0064DA3CAF6043`
  - `TV-Atlas-1.14.0-mac-arm64.zip` 135,794,516 bytes `0AF27A70384CBD3D25293E049162AA7A6A0333F2D83977698E158A61F93D5F7C`
- 发布：源码提交 `e1b5052a1e09f1cf2dba1edd6753f689eb379ab5` 已推送 `main`，tag `v1.14.0` 指向该提交；GitHub Release `v1.14.0` 已发布（release id `506015397`，发布时间 `2027-01-01T01:32:58Z`）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows asset id `981192177`、Linux `981192238`、macOS x64 `981194712`、macOS arm64 `981197783`；发布页 <https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.14.0>；GitHub Actions CI run `53069739909`（head `e1b5052`）7/7 jobs success（Dependency audit、Ubuntu/Windows/macOS Test、Windows Package + asar smoke、Linux/macOS Package + asar smoke）；旧 Release 与旧产物全部保留。
- 构建环境与保留：复用 50 主机既有 `node:22-slim` 镜像；本轮未删除旧构建目录/旧镜像（`/tmp/tv120-build`、`/tmp/tv130-build` 等保留待确认），未执行全局 prune；`verify-1.3.2-layout.png` 保留未提交。
- 限制：真实局域网 ASR 端点验收未执行（无可用端点）；Linux/macOS 按需字幕模型/体积裁剪、流式翻译自修订 PoC、2×2 多画面、profiles/EPG 时间线、签名公证、CI 自动测试覆盖增强未做。

### 9.13 v1.15.0 mili-tts 精修音色与内置/本地部署开关（2027-01-01，已发布 GitHub Release）
- 功能：字幕朗读新增引擎 `mili-tts`，使用官方三款精修音色 `suqing`（苏晴，女声默认）、`linxi`（林溪，女声）、`luchuan`（陆川，男声）；新增「使用本地部署服务（关闭则使用应用内置 mili-tts 引擎）」开关：内置模式使用随应用打包的官方 v0.3.1 SIMD WASM 运行时离线合成（`mili-tts/` 约 12.09 MB），本地模式请求 OpenAI 兼容 `POST {server}/v1/audio/speech`（`{model:'mili-tts', input, voice, speed, response_format:'wav'}`），支持自定义地址与可选 Bearer API Key（默认地址 `http://192.168.0.50:8765`）。
- 实现：新增 `mili-tts-shared.js`（67 行/2,202B）、`mili-tts-runtime.js`（305 行/11,108B）、`mili-tts-worker.js`（187 行/7,415B）与 `mili-tts/` 资产（含上游 LICENSE/NOTICE）；`tts-engine.js` 按 provider 分流并缓存 MIME；`subtitle.js` 新增 `ttsMiliMode/ttsMiliServerUrl/ttsMiliApiKey` 与 `ttsProvider:'mili'` 音色规范化；`main.js`/`preload.js` 接入运行时生命周期与 IPC；`renderer/index.html`、`styles.css`、`app.js`、`tts-player.js`、`subtitle-settings.js` 接入设置 UI/试听/播报；`package.json` 1.15.0，`build.files`、`asarUnpack`、`lint:syntax` 同步。
- TTS 配置去门控：设置页「语音播报译文」可随时勾选保存，`subtitle.js` 清洗不再因 `translateEnabled:false` 清掉 `ttsEnabled`；运行时仍由 `syncTtsConfig` + `subtitleTtsGateOpen()`（字幕运行中 + 翻译开启）门控播放与 PiP 播报按钮，关闭字幕/翻译只停播不清除已保存配置；移除 `forceDisableSubtitleTts`；UI 提示改为「配置可随时保存，运行中开启字幕和翻译后自动生效」。
- 单测与打包：Windows `lint:syntax` 通过；`npm test` **176 pass / 0 fail / 0 skipped**（`tests/v1150-mili-tts.test.js` 6 条含未开翻译预配置保留断言；v170/v171 断言同步为配置独立于翻译态）；`npm run dist` 生成 `release-1.15.0/TV-Atlas-1.15.0-win-x64.exe`（438,658,357 bytes，SHA-256 `2279958E296935F3D5E3DDF81AD742A28936B3AEFF2683567422B6FA9ADFEC86`）；`verify-package.js` 通过（1.15.0、711 files、2,333,337 bytes、无模型、含并无缺失 mili-tts 的 wasm/trunk/yomi/3 个 FiLM 音色与 asar.unpacked 文件）。
- Electron E2E：源码与 Windows 打包版（`SMOKE_EXE=dist\win-unpacked\TV Atlas.exe`）`tools/electron-smoke.js` 均 `ok:true`、`failures:[]`、`exceptions:[]`、`ttsE2e:{builtinOk:true, localOk:true}`；新增去门控断言 `ttsInitiallyDisabled:false`、`ttsFieldsVisible:true`；内置模式实测返回 `provider:'mili'/mime:'audio/wav'/voice:'linxi'` 且音频非空；本地模式对本地 mock 服务验证请求路径 `/v1/audio/speech`、Bearer 鉴权、`model/voice/speed(1.1)` 与 250ms WAV 时长解析；开关 UI 可见性与三音色列表 `suqing,linxi,luchuan` 正确。
- 跨平台构建（50 Docker `node:22-slim`，`/tmp/tv150-build-r2/proj-1.15.0`）：`lint:syntax` 通过；`npm test` **175 pass / 0 fail / 1 skipped**（共 176 条）；AppImage 与 macOS x64/arm64 zip 构建成功；三份 `app.asar` `verify-package.js` 均 `ok:true`（1.15.0、712 files、2,332,769 bytes、无模型）；macOS 两 zip `unzip -tq` 无错误、`Info.plist=1.15.0`；`release-1.15.0/` 已归档四平台包：
  - Linux `TV-Atlas-1.15.0-linux-x64.AppImage` 156,332,272 bytes `7F7D21CAE6FD2649C43F5E8025CD73725700270DC39B5EB39288AC6619619914`
  - macOS x64 `TV-Atlas-1.15.0-mac-x64.zip` 150,791,215 bytes `6253F849A70A0B8D64F2B0DF6BAA9F2548AA6F47499A4090530A0AD8EB18D857`
  - macOS arm64 `TV-Atlas-1.15.0-mac-arm64.zip` 146,640,379 bytes `115CD53A5D078131673B5333FAAEFAF25B2F827C537B8C6AB542BB68767EFEC9`
- 依赖审计与清理：`npm audit --omit=dev` 0 漏洞；旧 `/tmp/tv150-build` 构建目录与既有机密/镜像未删除；`verify-1.3.2-layout.png` 保留未提交。
- 发布：源码提交 `e59d592e36a4b2e2edef704770cda48eee2d0489` 已推送 `main`，tag `v1.15.0` 指向该提交；GitHub Release `v1.15.0` 已发布（release id `506170661`，发布时间 `2027-01-01T05:45:48Z`，<https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.15.0>）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows `982082575`、Linux `982090450`、macOS x64 `982092822`、macOS arm64 `982095022`；GitHub Actions CI run `53096329131`（head `e59d592`）7/7 jobs success（Dependency audit、Ubuntu/Windows/macOS Test、Windows Package + asar smoke、Linux/macOS Package + asar smoke）；旧 Release 与旧产物全部保留。
- 未做/待确认：50 mili-tts 未启用 Bearer 鉴权（内网开放）；天气 App 内置 mili 未开始；`verify-1.3.2-layout.png` 保留未提交；旧 `/tmp/tv150-build` 构建目录保留未删。

### 9.14 v1.16.0 Docker Web 安全加固与字幕翻译多端点级联/熔断（2027-01-02）
- 功能：按 2027-01-02 巡检建议实施 P0 Docker Web 监听/鉴权/CORS 安全加固与 P1 字幕翻译多端点级联/熔断；修复原 Dockerfile 缺少 `package.json`、`artwork-proxy.js`、`network-guard.js` 的问题。
- 实现：`server/server.js` 导出 `createTvAtlasServer` 等（默认 `127.0.0.1:7094`；`TV_ATLAS_TOKEN` 可选 Basic/Bearer；`/api/health` 最小化为 `{ok,version,authRequired}`；`TV_ATLAS_CORS_ORIGIN` opt-in；四项安全头；64KB 请求体上限 413）；`server/core.js`/`artwork-proxy.js` 增加 `corsOrigin` 选项；`docker-compose.yml` 改 `127.0.0.1:7094:7094`、`HOST=0.0.0.0`、`tv-atlas-web:1.16.0`、`no-new-privileges`、`cap_drop: ALL`；`subtitle.js` 新增备用翻译配置/`translationEndpointList`/`translateWithQwenDetailed`/`translateStreamWithQwen`/`resetTranslationFailoverState`、30s 冷却、流式 SSE 故障切换、`translationLogger` 作用域修复；`renderer/index.html`/`app.js`/`subtitle-settings.js` 接入三个备用端点输入与测试结果扩展；`tests/v1160-features.test.js` 6 条；`tools/electron-smoke.js` 增加 `translationFallbackControls` 校验。
- 单测与打包：Windows `lint:syntax` 通过、`npm test` **182 pass / 0 fail / 0 skipped**；`npm audit --omit=dev` 0 漏洞；源码/Windows 打包版 Electron smoke 均 `ok:true`、`failures:[]`、`exceptions:[]`、`translationFallbackControls:true`、`ttsE2e:{builtinOk:true,localOk:true}`；`verify-package.js` Windows `ok:true`（1.16.0、711 files、2,343,450 bytes、无模型）；Linux/macOS 三份 asar `ok:true`（1.16.0、712 files、2,357,240 bytes、无模型）。
- Docker 实机验证（50 主机）：`docker build` 基于当前源码成功生成 `tv-atlas-web:1.16.0-test`；设置 `TV_ATLAS_TOKEN=test-token` 的临时容器 `/api/health` 200（含安全头）、`GET /` 与未认证 `POST /api` 均 401、Bearer `/api` 200、Basic `/` 200，容器日志版本 1.16.0 且提示 auth on；测试容器/镜像与临时目录随后清理。
- 跨平台构建（50 Docker `node:22-slim`，`/tmp/tv160-build/proj-1.16.0`）：`lint:syntax` 通过；`npm test` **181 pass / 0 fail / 1 skipped**（共 182 条）；AppImage 与 macOS x64/arm64 zip 构建成功；macOS 两 zip `unzip -tq` 无错误、`Info.plist=1.16.0`；`release-1.16.0/` 四平台包：
  - Windows `TV-Atlas-1.16.0-win-x64.exe` 438,660,332 bytes `C231C4D8E90238345E78F4AFDF526CDAFCC407ECDD878CD367316573E7E6CF27`
  - Linux `TV-Atlas-1.16.0-linux-x64.AppImage` 156,336,465 bytes `CDA1601DCF42CAB9B21F2B4971F9EC1DCE41A5B0485D15DCCECD2DF47625FA04`
  - macOS x64 `TV-Atlas-1.16.0-mac-x64.zip` 150,793,622 bytes `398D2E0F3890A6A2E10605483FF345DC8EF437FF441BC1B63FBD96D8CDB06882`
  - macOS arm64 `TV-Atlas-1.16.0-mac-arm64.zip` 146,642,786 bytes `C2B4847C1968B5AF19541F7BCCA2C95E9BB707444299B31808A760135F8FD069`
- 清理：完成构建后清理 50 主机 `/tmp/tv120-build`–`/tmp/tv150-build*`、`/tmp/tv160-build`、本次源码包/脚本/日志与 `tv-atlas-web:1.16.0-test` 镜像；保留 `node:22-slim`、其他项目容器/镜像、mili-tts 服务与 OpenMAIC 备份；不执行全局 prune；本地 `%TEMP%` 中 251 个 TV Atlas 临时构建/测试目录与文件已清理。
- 发布：源码提交 `5a0f0a548254df13a104ed09ec103663fc05efec` 已推送 `main`，tag `v1.16.0` 指向该提交；GitHub Release `v1.16.0` 已发布（release id `507098047`，发布时间 `2027-01-02T01:10:46Z`，<https://github.com/fuermos/tv-atlas-extended/releases/tag/v1.16.0>）；四平台资产均 `state=uploaded` 且 API digest 与本地 SHA-256 一致：Windows `986873578`、Linux `986879442`、macOS x64 `986881678`、macOS arm64 `986883679`；GitHub Actions CI run `53227624686`（head `5a0f0a5`）7/7 jobs success；旧 Release 与旧产物全部保留。
