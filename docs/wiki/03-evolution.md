# 03 · 演进路线与版本历史

## 阶段一：Web 复刻与 Docker 部署（1.0.x）

- 目标：复刻 `https://plugins.omarchy.org/plugin.html?id=dincercelik.tv-atlas` 的地球仪 + 全球电视频道体验，部署到自有 Docker 环境，并支持单文件多平台版本。
- 产出：共享核心 `server/core.js`（Famelack 频道抓取/缓存、HLS 中继、SSRF 防护）、Web 渲染层、`Dockerfile` + `docker-compose.yml`（`node:20-slim`，端口 7094，数据卷 `./data:/data`）。
- 兼容：HLS 中继兼容 VPN/代理的 fake-IP DNS（`198.18.0.0/15`）。

## 阶段二：Electron 多平台桌面端（1.0–1.1.2）

- 目标：Windows / Linux / macOS 单文件或压缩包交付，保留 Web 版。
- 能力：无边框窗口、系统托盘、全局媒体键、深浅色主题、窗口状态记忆、YouTube 应用内登录窗口与「在浏览器打开」、YouTube Error 153 修复（补齐 Referer/Chrome UA/client hints，监听 iframe 导航）。
- 打包：electron-builder，Windows portable exe、Linux AppImage、macOS x64/arm64 zip。

## 阶段三：1.1.3 — Windows 实时中文字幕（Whisper 整句）

- 目标：给 Windows 桌面版增加实时简体中文字幕，使用 OpenAI 兼容接口翻译。
- 方案：
  - 渲染层 `getDisplayMedia` 采集系统回环音频 → 16 kHz Int16 PCM → IPC。
  - 主进程能量 VAD（600ms 静音收句、5.2s 上限）→ Whisper base ONNX q8（`@huggingface/transformers`）整句识别，auto 语言时额外检测语言 → 非流式翻译 → 单句双语叠加。
  - Whisper worker 随应用启动/停止；设置弹窗配置接口地址、模型、API Key、源语言、是否双语；`Ctrl+Shift+C` 开关。
- 局限：端到端延迟约 2–8 秒；单句覆盖，没有上下文滚动。
- 发布：GitHub `v1.1.3`，含 Windows x64、Linux x64、macOS x64、macOS arm64 四个附件（内网 Gitea 镜像仓库已于 2026-12-18 删除释放空间）。

## 阶段四：1.2.0 — 低延迟实时字幕

- 动因：用户反馈字幕延迟明显，并提出“预播放缓存字幕”的想法；调研后判断 YouTube iframe/系统回环无法预读未来音频，需从识别与翻译链路本身降延迟。
- 实施：
  1. 引入 `sherpa-onnx-node@2.0.4` + SenseVoiceSmall int8（中/英/日/韩/粤，CPU）。
  2. 实时 VAD 切句：340ms 静音、3.4s 上限、160ms 重叠；前缀部分解码 + LocalAgreement 稳定前缀。
  3. 翻译切换为 SSE 流式输出，支持取消/最新前缀优先/句末最终翻译；中文/粤语直通。
  4. 滚动字幕带（最近 3 条，最新高亮，译文流式原位更新）。
  5. Whisper 保留为准确/多语言回退；双引擎改为独立子进程，解决 Windows 下两个 `onnxruntime.dll` 冲突。
  6. 设置弹窗新增识别模式选择与粤语语言选项。
  7. 文档体系：README、THIRD_PARTY_NOTICES、`licenses/`、`docs/wiki/`、`HANDOFF.md`。
- 发布范围：Windows x64 便携单文件 + Linux x64 AppImage + macOS x64 / arm64 zip（四平台 1.2.0）；实时字幕仍仅 Windows，Linux/macOS 为不启用字幕的完整桌面端，包内仍附带模型资源以便后续复用。

## 阶段五：1.2.1 — 纯音乐识别

- 动因：用户试用 1.2.0 后提出“纯音乐时字幕提示是音乐就行，不用翻译”；此前能量 VAD 会把持续音乐当作语音送入 ASR，模型对器乐常幻觉出 `The.` / `我.` / `。` 等短文本并触发翻译。
- 调研与取舍：
  - 实测 SenseVoiceSmall 返回 `event` 字段；纯器乐片段（合成音乐与 SoundHelix 真实器乐）稳定为 `<|BGM|>` + 极短/噪声文本。
  - 但“人声 + 背景音乐”同样返回 `<|BGM|>`，因此不能仅凭 BGM 事件判定纯音乐；最终规则为 `BGM + 空/噪声/极短碎片`，完整句子继续走正常识别与翻译。
  - 未新增 Silero VAD/音乐分类模型，避免增加包体与子进程复杂度；用现有 SenseVoice 事件完成分类，Whisper 准确档通过同一 SenseVoice 子进程辅助判断。
- 实施：
  1. SenseVoice worker 透传 `event` 字段。
  2. `subtitle.js` 增加 `isMusicResult` 判定、连续两次部分命中后的“音乐”预览、最终“音乐”结果（不调用翻译、不更新上下文），带 BGM 人声仍正常翻译。
  3. 渲染层 `music` 行状态：连续音乐复用同一条字幕行；音乐预览若被真实语音覆盖则自动清理。
  4. 新增 5 条分类单元测试与真实模型/Whisper 集成验证；构建 Windows 1.2.1 便携包到独立目录 `release-1.2.1/`，保留 1.2.0 全部产物。

## 阶段六：1.2.2 — hy-mt2 翻译调度优化（已发布 Windows 测试包）

- 动因：用户实际使用本机 LM Studio + `hy-mt2-1.8b`，反馈“翻译部分改善不明显”。实测模型正常请求很快（首字 20–66ms、整句 90–130ms），但 LM Studio 偶发 700–900ms 首字/流尾停顿；7.15s 英文样例触发约 10 次翻译请求，半句直译连续覆盖，听感像频繁变化但质量不稳定。
- 调研与取舍：
  - 对比当前/精简/口语化/Hy-MT2 模板提示词，速度与质量无明显差异，部分模板更生硬 → 本轮不改提示词、不换模型。
  - Qwen4 思考模式会耗尽 `max_tokens` 产生空译文，但当前用户并非 Qwen4；请求体加 `chat_template_kwargs:{enable_thinking:false}` 对 hy-mt2 无副作用（reasoning=0）且兼容思考模型，已保留。
  - 主要问题在调度：触发过密、单请求被卡顿阻塞、流式结束重复事件、最终句重复翻译、噪声残影。
- 实施：
  1. 部分翻译门控：英文首次 ≥2 词（或 ≥8 字符），CJK 首次 ≥4 单位；后续稳定前缀新增 ≥2 英文/数字词或 ≥3 CJK 单位才重译；单个长单词增量也不触发（实测多一次半句请求）。
  2. 流式卡顿 supersede：旧部分请求已出过译文且新前缀达标（旧请求 ≥120ms）时中止旧流并发起最新前缀；controller 身份校验防止旧 `.finally`/`.then` 影响新请求。
  3. 句末复用：`normalizeComparableSource` + `canReusePartialTranslation`，规范化一致且 `partialDone` 时复用部分译文；真实短句因稳定前缀常停在句尾前几词，复用命中少，主要作为边界优化。
  4. 事件去重：`lastEmittedTranslation` 消除 onDelta 与 Promise 完成重复发送。
  5. 噪声 discard：`subtitle-result {discard:true, final:false}`，渲染层按 id 移除噪声/失败临时行。
  6. 失败源记录 `partialFailedSource`，避免同一稳定前缀失败后反复请求。
  7. 单测新增 8 条（总 13/13）；真实 hy-mt2 英文 e2e 请求数 10→7，日文 5 次；注入 1000ms 卡顿验证 supersede；音乐集成 7 项回归通过；Windows 1.2.2 便携包干净探针通过，旧产物保留。
- 产物：`release-1.2.2/TV-Atlas-1.2.2-win-x64.exe`，Windows x64 本地测试构建，源码已推送 GitHub `main` 并发布 GitHub Release `v1.2.2`；细节见 [releases/v1.2.2.md](releases/v1.2.2.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 阶段七：1.2.3 — 完整分句翻译、提前收句与翻译缓存（本地测试构建）

- 动因：1.2.2 把英文 7.15s 样例请求压到 7 次，但仍会翻译未说完的半句并出现 “部落首领呼吁” 之类半句错译；同时用户提出“同样内容不二次翻译”的缓存诉求。
- 调研与取舍：
  - 直接整段稳定前缀直译会让 hy-mt2 对未闭合句尾做猜测；改为只翻译稳定前缀中已闭合的完整分句，末尾半句等待句末最终翻译（用少量预览延迟换译文自然度）。
  - SenseVoice 会给每个 partial 自动补句末标点，两个相同 partial 会把假句号写进 `committedText`，若按末尾句号切句会把英文切碎；因此末尾句末标点只用于“提前收句”判断，不作为部分翻译分句边界，并清理滞留的尾部句号。
  - 提前收句最初尝试 64ms 静音门槛，实测把一句切成三段并产生错译；收紧为 `silenceMs >= 224ms` 才允许提前收句，静音收句 340→280ms、部分间隔 360→280ms。
  - 真正 LLM KV cache 在 LM Studio/llama.cpp 服务端，OpenAI 兼容接口不可直接控制；应用层实现有界 LRU 翻译结果缓存（512 条）等价消除重复翻译请求，并保持固定系统提示词便于服务端自身复用 KV。
- 实施：
  1. `subtitle.js` 新增 `extractCompleteClauseSource`、`previewTranslationSource`、`endsWithSentencePunctuation`、`shouldEarlyFinalizePartial`、`createTranslationCache`、`translationCacheKey`；导出供单测。
  2. 部分翻译只发已闭合分句；无标点长句 ≥12 英文/数字词或 ≥24 CJK 单位兜底整段预览；末尾自动句号不触发半句翻译。
  3. 提前收句：部分结果到达时若静音 ≥224ms 且文本以句末标点结束，立即最终解码（`sense early finalize`）。
  4. 512 条 LRU 翻译缓存：部分/最终命中直接复用、0 请求；最终命中优先于 `canReusePartialTranslation`；缓存不随 `resetSession` 清空、按 baseUrl/model 隔离、只存成功译文。
  5. 单测新增 5 条（总 18/18）；真实 SenseVoice + hy-mt2 英文 e2e 请求 7→2、日文 5→3，英文无半句错译；两轮缓存 e2e 首句命中 `translate final cache hit`；音乐/语音 7 项回归 PASS；Windows 1.2.3 便携包干净探针通过，旧产物保留。
- 产物：`release-1.2.3/TV-Atlas-1.2.3-win-x64.exe`，本地 Windows 测试构建，源码在 GitHub `main`（未发 Release）；细节见 [releases/v1.2.3.md](releases/v1.2.3.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 阶段八：1.2.4 — 持久化类 Redis KV 翻译缓存（本地测试构建）

- 动因：用户澄清要的是“类似 Redis 的 KV 缓存”（持久化、重启后仍命中、跨采集会话复用），而不是 LLM 服务端 KV cache；并要求先看 `dlsandy/Transub-Player` 与 GitHub 现有方案再实施。
- 调研与取舍：
  - Transub-Player 仓库未声明许可证（不能复制代码），实现是按媒体路径哈希的磁盘 TSV 缓存，只在同一媒体内复用；借鉴其持久化与目标语种校验思路，但因其隔离粒度太细且无 TTL/容量/模型维度，不采用文件方案。
  - GitHub 现有项目（real-time-translator、LST、subtitle-translator、llm-cache-proxy）验证了 SQLite WAL / IndexedDB 本地持久化 + LRU 的可行性；GPTCache 语义缓存过重且字幕有误命中风险；Redis 作为可选共享后端更合适。
  - Electron 45 内置 Node 24.24.0 与 SQLite 3.54.1，`node:sqlite` 零原生依赖可直接加载，避免 better-sqlite3 等原生模块 rebuild 与多平台打包成本。
  - 选型：默认 SQLite 本地 KV + 512 条内存 LRU；Redis 作为可选共享后端（失败 30 秒退避并回退本地 SQLite 兜底）；key 升 v2 加入目标语言与提示词版本；默认 TTL 30 天 / 5 万条 / 50MB；损坏库改名 `.corrupt-<ts>` 保留不删。
- 实施：
  1. 新增 `translation-cache-store.js`：`createTranslationCache`、`createSqliteStore`、`createRedisStore`、`createTranslationCacheManager`；SQLite 表/索引/维护/LRU/TTL/体积裁剪、损坏恢复、`node:sqlite` 不可用回退内存；Redis 懒加载 `ioredis@6.2.0`、180ms 超时、30s 退避；`clear` 清三层并 `VACUUM`+截断 WAL；`stats` 返回条目/文件大小/Redis 状态/命中统计。
  2. `subtitle.js` 接入 manager：缓存 key v2、`cacheBackend`/`redisUrl` 配置与校验、异步部分/最终翻译查缓存并做会话/epoch 防过期、`finalTranslationStarted` 防重、`resetSession` 不清缓存、`stop()` 关闭 store。
  3. `main.js` / `preload.js` 新增 `subtitle:cache-stats` / `subtitle:cache-clear`；字幕设置新增缓存模式、Redis 地址、缓存状态与清空按钮。
  4. 单测新增 11 条（总 29/29）；Electron 45 内置 Node 验证重启命中与 ioredis 加载；真实 SenseVoice + `hy-mt2-1.8b` e2e：首轮 2 请求、重启新实例同音频 0 请求且 2 条 SQLite 命中、清空移除 2 条；真实 ioredis 连接关闭端口 127ms 回退本地；Windows 1.2.4 便携包干净探针通过，旧产物保留。
- 产物：`release-1.2.4/TV-Atlas-1.2.4-win-x64.exe`，本地 Windows 测试构建，源码在 GitHub `main`（未发 Release）；细节见 [releases/v1.2.4.md](releases/v1.2.4.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 阶段九：1.2.5 — 无标点语言尽早草稿预览与句末投机翻译

- 动因：用户反馈 1.2.4 韩语/日语字幕翻译仍有明显延迟；真实日志 23 个 utterance 中 12 个触达 3.4s 上限、`translate partial ok` 0 次，无标点连续语音无法触发 1.2.3 的“完整分句”预览，首条译文 3.5–4s 才出现。
- 调研与取舍：
  - 早期方案“稳定前缀 ≥200ms 才发草稿”被否决：LocalAgreement committed 在连续语音中每 280–330ms 更新一次会重置计时，永不触发；改为闭合分句优先 + CJK ≥4 单位 + **每 utterance 最多一次**草稿。英文等拉丁语言不做早草稿，避免半句诱导模型乱猜。
  - “更早收句上限 3400→2800ms”经真实 e2e A/B 否决：会截断日文长句、丢失后半句上下文导致译文错误且请求数飙升；保留 `maxUtteranceMs=3400`，将 `EARLY_FINALIZE_MIN_SILENCE_MS` 由 224 调至 256ms，避免异步翻译负载下 224ms 边界竞争误切短句。
  - 句末投机翻译：ASR 最终解码期间并行翻译最后假设/稳定前缀；最终文本规范化一致才复用，否则取消并走常规最终翻译；取消/丢弃/切会话必须清理。
  - 设置新增“预览翻译”下拉（尽早预览 / 完整分句），旧配置缺省自动归 `early`。
- 验证：单测 33/33（新增 4 条预览门控/投机复用/previewMode/参数测试）；音乐/语音集成 7/7；真实 SenseVoice + `hy-mt2-1.8b` e2e：日文首条译文 4485→1690ms（-62%）、最终 4383/7054ms、4 请求（2 draft + 2 speculative 全复用）；韩语首条 4000→1374ms（-66%）、最终 4071/7787/7834ms、6 请求（2 draft + 2 speculative 未复用 + 2 最终），最终译文与 1.2.4 一致；`clause` 与英文回归正常；Windows 1.2.5 便携包干净探针通过（`version=1.2.5`、默认 `previewMode=early`、双引擎 ready），旧产物保留。
- 产物：`release-1.2.5/TV-Atlas-1.2.5-win-x64.exe`，本地 Windows 测试构建，源码在 GitHub `main`（未发 Release）；细节见 [releases/v1.2.5.md](releases/v1.2.5.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 阶段十：1.2.6 — 内置短语包与术语表（翻译链路本地优先，已发布 GitHub Release v1.2.6）

- 动因：1.2.5 把首条译文压到 1.3–1.7s 后，瓶颈转移到“每句都要等模型”。用户提出“能不能通过现有开源的一些翻译字典技术提高翻译效率”，目标是让高频短句不再经过 LLM。
- 调研与取舍：
  - **精确短语包**（自建 JSONL，只读内置 + 用户可扩展）：命中即本地返回，零请求；与用户翻译 KV 缓存分离，清缓存不会丢内置包。
  - **术语表 + 占位符保护**：把专有名词替换成 `⟦G1⟧` 再翻译，返回后还原，避免模型改写人名/台名。
  - **短句规范化 + 近似匹配**：NFKC/小写/去标点后比较；仅 ≤24 字符、长度差 ≤2、相似度 ≥0.94 才命中，长句永不做模糊，避免整句误配。
  - **重复音折叠**：真实韩语 e2e 中 ASR 输出 `시청해해주셔서 감사합니다`（多一个“해”），相似度 0.9375 < 0.94 未能命中；改为先折叠连续重复的假名/谚文字符再精确匹配，成功命中且不影响拉丁词。
  - **否决项**：CC-CEDICT / JMdict 逐词查表（直译词序不可用，且 CC BY-SA 需署名与同方式共享）、OmegaT/Translate Toolkit 代码集成（GPL）、语义向量缓存（误命中）、按媒体文件缓存。
- 查找顺序：短语包（精确 → 唯一源 → 折叠重复音 → 短句近似）→ KV 缓存 → LLM 流式翻译；partial/speculative/final 三处均先查表。
- 验证：单测 46/46；短语包 155 条（ja 61 / ko 51 / en 43）、0 重复 0 非法；真实 SenseVoice + `hy-mt2-1.8b`：日文样例 **0 次请求**、三句全部本地命中，最终 1340/3767/6978ms；韩语样例首条译文 1273ms、仅 1 次被丢弃请求，第三句经折叠命中；Windows 1.2.6 便携包与 unpacked 干净 profile 探针通过（`phrases=155`、复选框默认勾选）。
- 产物：`release-1.2.6/TV-Atlas-1.2.6-win-x64.exe`（418,788,471 bytes，SHA-256 `0AC03649…D77E9`），旧产物全部保留；已发布 GitHub Release `v1.2.6`（release id `487915766`，资产 id `901184585`）；细节见 [releases/v1.2.6.md](releases/v1.2.6.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 阶段十一：1.2.7 — 内置短语包扩充到 825 条（已发布 GitHub Release v1.2.7）

- 动因：1.2.6 内置短语包只有 155 条，用户要求“继续扩充”，把高频套话覆盖到更多节目场景，同时保持旧版本产物不变。
- 改动：
  - `dictionary/phrases.jsonl` 155 → **825 条**（新增 670：ja +266 / ko +193 / en +211；最终 ja 327 / ko 244 / en 254）；覆盖寒暄/客套/致谢/道歉/指令回应/日常问答/新闻播报套话/天气灾害/YouTube 订阅点赞与结束语/广告前后衔接/体育娱乐反应等；全部自写整理，不含版权字幕语料。
  - `FUZZY_MAX_CANDIDATES` 240 → **600**，候选池变大后避免长句近似命中被截断；无语言提示的全表近似未命中实测 500 次约 1ms，性能可忽略。
  - `tools/build-dictionary-pack.js` 头部注释改为通用 `# TV Atlas 内置短语包`；新增 1 条扩充包抽样 + 长句 1 字差异 `layer=fuzzy` 命中测试。
  - 版本升 1.2.7，三平台 artifactName 更新，`.gitignore` 加 `release-1.2.7/`；1.2.0–1.2.6 产物全部保留。
- 验证：单测 47/47；短语包校验 `entries=825 duplicates=0 invalid=0`（ja 327 / ko 244 / en 254）；真实 SenseVoice + `hy-mt2-1.8b` e2e 用新增条目组成的日/韩/英音频：**最终句全部短语包精确命中**（英文 requests=0；日 requests=3、韩 requests=2 均为 early 草稿预览调用），最终结果日文 2003/4618/6952ms、韩文 1696/4492/6967ms、英文 1599/3984/6153/8644ms；Windows 1.2.7 便携包干净 profile 探针通过（`version=1.2.7`、双引擎 ready、`phrases=825, fuzzyCandidates=824, glossary=0`、设置页显示“短语包 825 条”）。
- 产物：`release-1.2.7/TV-Atlas-1.2.7-win-x64.exe`（418,796,562 bytes，SHA-256 `149F6B70F05C8DA0FDA9623A44E20706780B2B9D87E4A6F2AA5F1BF6C7FD72F7`），旧产物全部保留；已发布 GitHub Release `v1.2.7`；细节见 [releases/v1.2.7.md](releases/v1.2.7.md) 与 [05-iteration-log.md](05-iteration-log.md)。
## 阶段十二：1.2.8 — 缓存可见性治理 + 断句完整度与 Smart Turn 语义端点（已发布 GitHub Release v1.2.8）

- 动因：用户反馈“翻译缓存感觉没用上、放了一段时间没看到数据”，并要求优化音频断句完整度；1.2.5 的固定 280ms 静音/3.4s 硬切会误切短句或截断长韩语句。
- 改动：
  - 缓存统计：`getCacheStats` 改 async await `stats()` 修复 UI 恒为 0；SQLite `stats()` 新增 `cumulativeHits`/`hitRows`；设置弹窗打开时每 2 秒刷新并显示“磁盘累计命中 X 次 / Y 条”。
  - 缓存治理：key 升 v3（`v3|zh-Hans|p1|baseUrl|model|g<术语表哈希>|NFKC 归一化原文`）；草稿 partial 仅 `memoryOnly` 内存 LRU；归一化长度 <4 不落盘；speculative/partial 复用为 final 时补写最终 key；`createTranslationSingleflight` 合并同 key 并发请求；无术语表时读透旧 v2 行并异步迁移到 v3（有术语表时不复用旧行）。
  - 断句：新增 `evaluateSentenceCompleteness`、`decideSilenceEndpoint`、`pickUtteranceEvaluationText`、`currentUtteranceAssessment`；强完整句 256ms 静音可提前收句；SenseVoice 280ms 停顿后按完整度进入 pending（未完成最长 900ms、不确定 600ms 或 Smart Turn≥0.5、完整弱结尾 `prob<0.35` 延长）；3.4s 改软上限，续接型 incomplete 可延至 5.2s；语音恢复清除 pending 合并短停顿；pending 增加 220ms `setTimeout` 唤醒修复音频停止时永不收句；日/韩终结与续接规则增强；Whisper 保持 600ms/5200ms 与 `silence` 端点。
  - Smart Turn v3.2：新增 `smart-turn.js` 与 `tools/fetch-smart-turn-model.js`；`soniqo/Smart-Turn-v3.2-ONNX` int8（11.1MB，BSD-2-Clause，上游 pipecat-ai/smart-turn-v3），8s 音频窗口、`onnxruntime-node@1.20.1` 懒加载主进程；220ms 预算，失败/超时/并发占用自动回退文本规则；`LICENSE` 随包 + `licenses/Smart-Turn-BSD-2-Clause.txt` 入库并更新 `THIRD_PARTY_NOTICES.md`。
  - 版本 1.2.8，`.gitignore` 加 `release-1.2.8/`、`smart-turn/models/`；1.2.0–1.2.7 产物与 Release 全部保留。
- 验证：单测 **57/57**；音乐/语音集成 7/7；Smart Turn 真实 wav 概率探针（句末显著升高）；真实 SenseVoice + `hy-mt2-1.8b` e2e：日文 `pack_ja` 3 句 final 全短语包 exact（1976/4553/6927ms，收句 `silence_complete`/`early_punct`/`silence_complete`）、英文 `pack_en` 4 句全 exact 且 requests=0（1602/4002/6186/8678ms，全 `silence_complete`）、韩语 `ko_live` final 4105/7915/8090ms（长句 3424ms `maxlen`，短尾 `silence_turn` turn=0.99 352ms）；同音频双会话缓存 cold 6 请求/2 条落盘 → warm 4 请求/2 条磁盘命中/累计命中 2 次/0 写入；预置 v2 旧缓存样本升级后命中旧译文并自动迁移 v3（`entries=4`、`cumulativeHits=2`、`writes=2`）。
- 产物：`release-1.2.8/TV-Atlas-1.2.8-win-x64.exe`（**427,040,301 bytes**，SHA-256 `7A8B6E5C65EFA942259AF557B878DACFABF8306F16DA8D27F7AD801181818E70`）；Windows 便携包干净 profile 探针 exit=0（`version=1.2.8`、双 ASR 与 Smart Turn ready、缓存状态显示累计命中/语义断句文案）；已发布 GitHub Release `v1.2.8`（release id `488762872`，tag 指向 `262f849`，资产 id `904337900`）；细节见 [releases/v1.2.8.md](releases/v1.2.8.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 阶段十三：1.2.9 — 默认翻译模型改为 `hy-mt2-1.8b`（已发布 GitHub Release v1.2.9）

- 动因：用户发现新版本干净配置默认模型是千问（`qwen3-4b-instruct-2507`），要求使用实际验证的轻量翻译模型 `hy-mt2-1.8b`。
- 改动：
  - `subtitle.js`：`DEFAULT_SUBTITLE_CONFIG.model` `qwen3-4b-instruct-2507` → **`hy-mt2-1.8b`**；缺省/空白模型名补新默认，已保存的自定义模型名保留。
  - `tests/translation-scheduling.test.js`：新增默认模型/旧配置缺省补齐/自定义模型保留测试。
  - `package.json` / `package-lock.json`：版本 1.2.9，三平台 artifactName 更新；`.gitignore` 增加 `release-1.2.9/`；1.2.0–1.2.8 产物与 Release 保留。
  - `README.md`、`docs/wiki/**`：默认模型、LM Studio 快速配置（加载 `hy-mt2-1.8b`）、架构默认配置、选型/演进/测试发布/迭代记录与 Release 文档同步。
- 验证：单测 **58/58**；默认配置真实 LM Studio 冒烟 `{ok:true, model:"hy-mt2-1.8b", ms:430, translation:"大家好，欢迎观看直播。"}`；Windows 1.2.9 便携包干净 profile 探针 exit=0（`version=1.2.9`、默认配置与弹窗输入框均为 `hy-mt2-1.8b`、`subtitleTest` ok 499ms、双 ASR + Smart Turn ready）。
- 产物：`release-1.2.9/TV-Atlas-1.2.9-win-x64.exe`（**427,040,296 bytes**，SHA-256 `482539B3E0D96167421D9C2F596B743032E8D722CA14B4043249114B0B3CE988`）；已发布 GitHub Release `v1.2.9`（发布 ID/资产 ID 见 HANDOFF 与本轮 Release 文档）；细节见 [releases/v1.2.9.md](releases/v1.2.9.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 阶段十四：1.2.10 — Hy-MT3 via LM Studio、官方调用参数与字幕体验增强（已发布 GitHub Release v1.2.10）

- 动因：用户已在 LM Studio 加载 `hy-mt3-1.8b`，要求本轮把 MT3 接入与调研改进一起做，并明确“使用方不一定有显卡能跑”以及模型地址默认用 `192.168.0.3` 而不是 `127.0.0.1`；同时继续保持对低延迟和字幕可用性的迭代（延迟可观测、历史导出、独立悬浮窗）。
- 改动：
  - 翻译链路：默认 `model` → **`hy-mt3-1.8b`**、`baseUrl` → **`http://192.168.0.3:1234/v1`**；新增 `isLegacyLoopbackLmStudioUrl` 只在旧 `state.json` 为 `127.0.0.1`/`localhost`/`[::1]` + `:1234/v1` 时迁移到新默认，自定义地址/模型保留；`TRANSLATION_PROMPT_VERSION` 1→2（缓存 key p1→p2），`buildTranslationBody` 改为 Hy-MT3 官方单轮指令 + `temperature 0.7 / top_p 0.6 / top_k 20 / repetition_penalty 1.05` + 动态 `max_tokens`（128–512），术语表占位符自动切换保留指令；不再发送上一句上下文。
  - 字幕体验：新增会话延迟指标（首字幕/首译文/已记录句数）；新增字幕历史（最多 2000 条，停止后保留，新会话清空）与 TXT/CSV/SRT 导出（`subtitle-export.js` 纯函数 + `subtitle:export-history` 原生保存对话框）；新增独立置顶透明悬浮字幕窗（`renderer/overlay.html/js`，可拖拽、字号/透明度可调、位置尺寸持久化，默认关闭）。
  - 界面：模型输入 datalist（`hy-mt3-1.8b` / `hy-mt2-1.8b`），提示文案改为局域网 LM Studio，Redis 占位符改为 `redis://host:6379/0`；新增 `tests/subtitle-export.test.js`，更新调度/缓存/overlay 断言。
  - 版本 1.2.10，三平台 artifactName 更新，`.gitignore` 增 `release-1.2.10/`；旧版本目录与 Release 全部保留。
- 调研与验证：
  - LM Studio prompt/参数 A/B：hy-mt3 官方单轮+官方采样 avgFirst/avgTotal **51/198ms**（旧 current 107/227ms，加一上下文 65/273ms），hy-mt2 为 86/387ms（详情见 `02-technology-options.md` 6.6 与 `HANDOFF.md`）。
  - 单测 **63/63**；真实 LM Studio 默认配置 `testTranslation` ok（210ms，`hy-mt3-1.8b`）；真实 SenseVoice + Hy-MT3 e2e：韩语首译文 1284ms、final 4117/8262/8331ms（requests=6，SQLite 2 条），日语首译文 1701ms、final 5194/7084ms（requests=5）；持久化缓存 cold 6 请求/2 条 → warm 4 请求/2 条磁盘命中/累计命中 2 次/0 写入，p2 key 生效。
  - Windows 便携包：`release-1.2.10/TV-Atlas-1.2.10-win-x64.exe`（**427,047,082 bytes**，SHA-256 `73B3EE34EA236412C3F1BF74654D960056CFDFE542B42EEB64D048D39DF38DC6`）；干净 profile 探针 exit=0（`version=1.2.10`、默认值/弹窗 `hy-mt3-1.8b` + `192.168.0.3:1234/v1`、`subtitleTest` ok 98ms、双 ASR + Smart Turn ready、悬浮窗控件/开关/同步/隐藏正确、空记录导出提示与 CSV/SRT/TXT 选项）；悬浮窗离线渲染预览 `release-1.2.10/verify/win-1.2.10-overlay-preview.png`。
- 未纳入/暂缓：内置 llama.cpp/权重（用户明确先用 LM Studio，无显卡使用方走共享服务）；FireRedVAD/神经 VAD；音源隔离；非 Windows 1.2.10 构建。细节见 [releases/v1.2.10.md](releases/v1.2.10.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 阶段十五：1.2.11 — 多平台打包与 GitHub 一键升级（2026-12-20）

- 需求：用户要求“增加多系统版本打包，github一键升级功能”。1.2.10 之前最新多平台包仍是 1.2.0，1.2.1–1.2.10 仅构建 Windows；用户希望新一轮恢复四平台（Windows / Linux / macOS）发布，并在应用内直接检查 GitHub Release、下载、校验与一键升级。
- 技术选型：未引入 `electron-updater`（它更适配 NSIS/DMG/AppImage 安装器且依赖签名/发布元数据，对 Windows portable 与未签名 macOS zip 支持不完整），改为自研纯 Node `updater.js` + 主进程状态机 + 三平台替换 helper：
  - 检查：GitHub API `releases/latest` 为主，`releases.atom` 为回退；资产名统一 `TV-Atlas-<version>-<platformKey>.<ext>`；`platformAssetTarget` 覆盖 `win32/x64`、`linux/x64`、`darwin/x64|arm64`。
  - 下载：URL 白名单（仅本项目 GitHub releases 下载路径）、文件名安全校验、`.part` 流式写、大小与 API `sha256:<hex>` 校验、失败清理、成功复用已存在且哈希一致文件。
  - 升级：Windows portable 下载新版 exe，PowerShell helper 等旧 PID 退出后启动；Linux AppImage 备份 `.bak-<version>-<timestamp>` 后原子替换并 `nohup` 启动，失败恢复；macOS zip 用 `ditto` 解压到临时目录并替换 `.app`，不可写/AppTranslocation 时回退手动安装；日志写 `<userData>/updates/upgrade.log`。
  - 界面：顶部新增下载图标（发现更新显示红点），更新弹窗含当前版本/平台、状态、进度条、Release notes、检查更新/下载并一键升级/打开下载目录/打开发布页；托盘与 macOS 菜单增加 Check for Updates…。
  - 多平台构建：新增 `.github/workflows/build-release.yml`（workflow_dispatch，三平台矩阵构建与 artifact，上传到已有 Release 需手工填 `release_tag`）；实际 1.2.11 四平台包通过本机 Windows + 远端 `node:20-slim` Docker 交叉构建产出，`package.json` 三平台 target 与 artifactName 同步更新。
- 验证：单测 73/73（新增 10 条 updater 测试，全 mock fetch 无外网）；开发/便携 Windows 干净 profile 探针通过（`version=1.2.11`、更新弹窗可打开、GitHub API 检查成功、无更新状态/提示正确）；模拟可用更新状态验证红点、Release notes 与“下载并一键升级”按钮显示；Linux AppImage headless 探针与 macOS zip 结构检查通过（详见 [04-testing-and-release.md](04-testing-and-release.md) 与 [releases/v1.2.11.md](releases/v1.2.11.md)）。
- 产物与发布：Windows portable exe、Linux AppImage、macOS x64/arm64 zip 四个 1.2.11 资产发布到 GitHub Release `v1.2.11`；旧 `release-1.2.0`–`release-1.2.10` 与旧 Release 全部保留；实时字幕仍仅 Windows 启用，非 Windows 可使用播放与一键升级。

## 阶段十六：1.2.12 — 旧配置默认翻译模型版本化迁移（2026-12-20）

- 动因：用户反馈“hy-mt3-1.8b 模型用这个，目前默认配置还是旧的”。排查发现源码/打包默认早已是 `hy-mt3-1.8b` 与 `http://192.168.0.3:1234/v1`，但 1.2.10 只迁移了旧 loopback 地址，历史 `state.json` 中保存的旧默认模型（1.2.9 的 `hy-mt2-1.8b`、1.2.0–1.2.8 的 `qwen3-4b-instruct-2507`）仍被原样保留，导致从旧版升级的用户看到“默认配置还是旧的”。
- 方案：在 `subtitle.js` 引入 `SUBTITLE_CONFIG_VERSION = 2`、`LEGACY_DEFAULT_MODELS` 与 `migrateLegacySubtitleDefaults()`；旧配置缺少 `defaultsVersion`（或 `<2`）时，一次性把两个历史默认模型映射到 `hy-mt3-1.8b`，其他自定义模型保留，并写入 `defaultsVersion: 2`；`DEFAULT_SUBTITLE_CONFIG` 与 `sanitizeSubtitleConfig` 输出保留该版本字段；`main.js` 的 `loadState()` 在 sanitize 前调用迁移函数。迁移仅在旧配置执行一次，之后用户在设置中手动选回 `hy-mt2-1.8b` 保存不会被再次覆盖。详细方案对比见 [02-technology-options.md](02-technology-options.md) 6.8 与 [releases/v1.2.12.md](releases/v1.2.12.md)。
- 兼容性：缓存 key 含模型名，迁移到 `hy-mt3-1.8b` 后旧模型缓存不复用（不删旧缓存，按 TTL/LRU 自然淘汰）；提示词、断句、界面和其他配置不变。
- 验证：单测 **74/74**（新增 1 条旧默认模型/版本迁移测试）；Windows 1.2.12 便携包旧配置迁移探针（旧 `127.0.0.1` + `hy-mt2-1.8b` → `192.168.0.3` + `hy-mt3-1.8b` + `defaultsVersion:2`，弹窗显示一致，手动改回 `hy-mt2-1.8b` 保存保留）与干净 profile 探针通过；Linux AppImage headless 迁移探针 exit=0 且 `state.json` 迁移一致；macOS x64/arm64 zip 完整性、架构、Info.plist 版本与 `app.asar` 内容检查通过。四平台 1.2.12 包同步产出并发布（详见 [04-testing-and-release.md](04-testing-and-release.md) 与 [releases/v1.2.12.md](releases/v1.2.12.md)）。

## 后续路线

| 优先级 | 方向 | 说明 |
| --- | --- | --- |
| 中 | 字幕延迟进一步优化 | 1.2.10 已切 Hy-MT3 官方参数（首 chunk 51ms 级）并新增延迟指标；后续可评估 FireRedVAD/神经 VAD 替换能量 VAD、按语言调 Smart Turn/续接上限、原生流式 Zipformer/Paraformer、部分解码并行化 |
| 中 | 更强模型可选档 | 调研 Rumble-2-Flash / FireRedASR2-CTC 作为句末修正或准确档（需先确认 sherpa-onnx-node 绑定支持）；翻译可试 Hy-MT2-7B 以质量优先；完整分句翻译已在 1.2.3 实现 |
| 中 | 本地翻译模型选项 | 1.2.10 已默认接入 LM Studio 服务端 `hy-mt3-1.8b`（不要求使用方有显卡），仍兼容 Ollama/vLLM/云端 OpenAI 接口；内置 llama.cpp 与权重分发因包体与显卡要求暂缓 |
| 中 | 发布与多平台 | 1.2.2–1.2.12 已陆续发布 GitHub Release；1.2.11 恢复 Windows/Linux/macOS 四平台包并加入应用内 GitHub 一键升级与 GitHub Actions 多平台构建 workflow，1.2.12 四平台同步发布；后续可评估代码签名/公证、差分下载与 tag 自动发布；Linux/macOS 字幕管线仍未纳入 |
| 中 | 多平台字幕 | Linux（PipeWire/PulseAudio monitor）与 macOS（ScreenCaptureKit/BlackHole）音频采集与模型分发 |
| 低 | HLS 预播放缓存 | 仅针对自有 HLS 播放器的可选延迟 1–2s 预翻译模式 |
| 低 | 翻译缓存增强 | 1.2.4 完成 SQLite 默认 + 内存 LRU + 可选 Redis、命中统计与清空；1.2.6 完成内置短语包 + 术语表 + 短句近似匹配；1.2.7 内置短语包扩充到 825 条；1.2.8 修复统计并完成 v3 key/草稿与碎片不落盘/单飞/v2 读透迁移；后续可评估命中统计导出、短语包在线更新、按频道维度清理（语义向量匹配暂不采用以免误命中） |
| 低 | 字幕导出 / 悬浮窗 | 1.2.10 已完成字幕历史 TXT/CSV/SRT 导出、会话延迟指标、独立置顶悬浮窗（字号/透明度/位置持久化）与仅当前活动显示；后续可评估导出样式定制、仅中文/仅原文模式、按频道归档 |

> Linux/macOS 1.2.0 构建已在 2026-12-18 完成（Docker `node:20-slim` 交叉构建，产物见 [releases/v1.2.0.md](releases/v1.2.0.md)）。1.2.2 已发布 GitHub Release `v1.2.2`；1.2.1（纯音乐识别）、1.2.3（完整分句 + 提前收句 + 翻译缓存）、1.2.4（类 Redis 持久化 KV 翻译缓存）、1.2.5（草稿预览 + 句末投机翻译）为 Windows x64 本地测试构建；1.2.6（内置短语包 + 术语表）、1.2.7（内置短语包扩充到 825 条）、1.2.8（缓存治理 + 语义断句）、1.2.9（默认模型 `hy-mt2-1.8b`）已发布 GitHub Release `v1.2.6`、`v1.2.7`、`v1.2.8`、`v1.2.9`；1.2.10（Hy-MT3 via LM Studio + 官方参数 + 字幕导出/悬浮窗）已发布 GitHub Release `v1.2.10`（release id `489636369`，tag 指向 `66b760c`，asset id `908674166`），1.2.11（四平台打包 + GitHub 一键升级）已发布 GitHub Release `v1.2.11`（release id `489695101`，tag 指向 `66a484c`），1.2.12（旧配置默认模型版本化迁移）已发布 GitHub Release `v1.2.12`（release id `489849852`，tag 指向 `e092f20`），见 [releases/v1.2.1.md](releases/v1.2.1.md)、[releases/v1.2.2.md](releases/v1.2.2.md)、[releases/v1.2.3.md](releases/v1.2.3.md)、[releases/v1.2.4.md](releases/v1.2.4.md)、[releases/v1.2.5.md](releases/v1.2.5.md)、[releases/v1.2.6.md](releases/v1.2.6.md)、[releases/v1.2.7.md](releases/v1.2.7.md)、[releases/v1.2.8.md](releases/v1.2.8.md)、[releases/v1.2.9.md](releases/v1.2.9.md)、[releases/v1.2.10.md](releases/v1.2.10.md)、[releases/v1.2.11.md](releases/v1.2.11.md)、[releases/v1.2.12.md](releases/v1.2.12.md) 与 [05-iteration-log.md](05-iteration-log.md)。

## 版本兼容与数据

- 1.1.3 及更早的产物保留在本机 `dist/`、`release-dist/`，未经用户确认不删除、不覆盖；发布新版本只用新文件名。
- 配置文件中的旧字幕配置会被 `sanitizeSubtitleConfig` 自动补齐 `engine: 'auto'`、1.2.4 新增 `cacheBackend: 'sqlite'` 与 `redisUrl: ''`、1.2.5 新增 `previewMode: 'early'`、1.2.10 新增 `overlayEnabled: false` / `overlayFontSize: 24` / `overlayOpacity: 0.85`，并把旧默认 `127.0.0.1`/`localhost`/`[::1]` 的 `:1234/v1` 地址迁移到 `http://192.168.0.3:1234/v1`、缺省模型补 `hy-mt3-1.8b`；1.2.12 新增 `defaultsVersion: 2` 并在 `loadState()` 一次性把缺少版本的旧配置中的历史默认模型 `hy-mt2-1.8b` / `qwen3-4b-instruct-2507` 迁移到 `hy-mt3-1.8b`（自定义模型与迁移后的手动选择保留），无需手动迁移；旧版无持久化缓存文件，首次启动 1.2.4+ 自动创建 `translation-cache.sqlite`（或选“仅内存”不落盘）；悬浮窗位置尺寸存于 `state.settings.overlayBounds`。
- 两个模型均不提交 Git；构建前运行 `npm run model:fetch`。

## 阶段十七：1.3.0 — 双源整合（TV / Radio）+ 字幕翻译双开关 + 多主题自定义配色（2026-12-23）

- **定位变化**：从“原版电视移植 + 字幕增强”推进为自有产品：同一地球仪与播放器内整合电视频道与网络电台，统一搜索/收藏/最近/字幕/翻译体验。
- **收音机整合**：
  - 接入 Radio Browser 多镜像（`de1/at1/nl1/fi1/all` 回退）与 24h 本地目录缓存；新增 `radio-world`/`radio-more`/`radio-country`/`radio-search`/`radio-random` 服务端动作；
  - 播放流统一走本地 `/stream` 中继，新增普通 M3U/PLS 首个流解析 + 302，与既有 HLS 重写并存；SSRF 防护与大小限制保留；
  - 顶部 TV/Radio 切换器、Radio 标签、收音机舞台（台标/FM 回退、LIVE RADIO、元信息、动态光晕、均衡器）、收藏/最近/上次电台隔离持久化；模式切换防竞态；
  - Windows 收音机播放复用系统回环实时字幕与翻译（已探针验证 `101 SMOOTH JAZZ` 播放 + 字幕启动 + 识别到语音/音乐）。
- **字幕 / 翻译双开关**：`translateEnabled` 配置 + 引擎级门控 + `abortPendingTranslations()`；UI 拆分「字幕」与「翻译」两按钮；关闭翻译时只显示原文、纯音乐显示“音乐”，不调用短语包/缓存/模型、不显示翻译中/失败；开启即恢复完整翻译链路。
- **多主题 + 自定义配色**：6 套主题（午夜/海洋/极光/森林/琥珀/晨光浅色）+ 强调色/背景色自定义（自动明暗与地图派生）+ `state.appearance` 持久化 + 地球仪 Canvas 同步。
- **调研与验证**：GitHub 同类项目调研（iptvnator、nostuwavzz、www-radio 等）写入 wiki 02 第 8 节；单测 80/80；Radio Browser 真实冒烟与源码/Windows 便携包探针通过；四平台同步构建发布。
- **后续路线（基于 1.3.0 调研与整体软件评估，按优先级）**：
  1. **高**：本地电台目录全文检索缓存（借鉴 nostuwavzz 的 SQLite FTS/离线目录）、台标 favicon 本地磁盘缓存（失效自动 FM 回退更稳定）；
  2. **高**：播放体验补齐——睡眠定时、自动重连/缓冲状态提示、电台/频道自定义 M3U 导入与分组（参考 iptvnator/m3u-editor）；
  3. **中**：EPG 节目单与“正在播放”元信息（Radio Browser 不提供统一 EPG，可用 ICY 元数据/在线节目单按需扩展）；
  4. **中**：字幕延迟继续优化——LRC/上下文术语记忆、热词自动积累与短语包增量更新（用户提出的“累计翻译数据打包/初始化常用语言”继续迭代）；
  5. **中**：Linux/macOS 实时字幕（PipeWire/PulseAudio monitor、ScreenCaptureKit/BlackHole 采集与平台二进制打包）；
  6. **低**：多语言界面、更多主题预设/壁纸、电台音质选择与均衡器可视化增强。

## 阶段十八：1.3.1 — 收音机字幕带与翻译缓存先读/预载（2026-12-23）

- **背景**：1.3.0 收音机 PiP 中字幕与“翻译中…”chip 叠在台名上；用户追问预加载缓存与字幕/翻译是否先读缓存，并继续询问音频→字幕更优方案。
- **收音机字幕布局**：PiP 舞台底部留白 + 贴底独立字幕带（普通 124px / expanded 170px），仅显示当前行、原文/译文各最多 2 行、渐变遮罩、隐藏普通 chip（只保留错误 chip），删除重复“翻译中…”气泡；台名/台标/均衡器保持在上方舞台区。源码与便携包探针 `overlapPx=0`。
- **翻译缓存补全**：
  - 核对读取顺序：短语包 → 内存 LRU → Redis → SQLite → LLM（partial/final）；ASR 原文本身不缓存，草稿 `memoryOnly` 不读磁盘。
  - 修复句末投机翻译绕过 KV 缓存的缺口：投机路径先查缓存，命中直接复用（`translate speculative cache hit`），未命中才发 LLM。
  - 启动热预载：SQLite `recent()` + manager `warm()` 将最近至多 512 条热条目灌入内存 LRU（不增加统计），日志 `translation cache preloaded entries=N memory=M layer=sqlite`。
- **验证**：单测 81/81；真实 SenseVoice + 假 LLM e2e：首轮 3 请求，重启第二实例预载 2 条，第二轮新增请求 1 次、投机缓存命中 1 次、最终缓存命中 2 次（`E2E_SPEC_CACHE_PASS`）；Windows 1.3.1 便携包探针 `version=1.3.1`、`overlapPx=0`、`consoleErrors=[]`。
- **遗留/下一步**：实时长句缓存命中天然低；可评估“缓存近邻时跳过投机”的谨慎优化；音频→字幕可做流式 Zipformer 草稿 + SenseVoice 定稿混合或 Qwen3-ASR 可选后端（详见 wiki 02 第 9 节）。


## 阶段十九：1.5.0 — 台标代理缓存、跨平台瘦身与外置 ASR 测试（2026-12-25）

- **背景**：1.4.1 发布后用户要求继续落地 P0（台标代理/缓存 + 安全校验、Linux/macOS 去掉无用字幕模型、外置 ASR 连接测试），并“把上游项目的改进都吸收进来，做兼容”。
- **上游核对**：`dincercelik/omarchy-tv-atlas` 最新 v1.1.0（`8676581`，2026-12-06）含台标校验/剪贴板边界/helper deadline/音频命令边界等加固；`AksharP5/omarchy-radio-atlas` 最新 `52424dd`（2026-12-16），近期 #95 放大国界清晰度、#90 文案与可访问性、#92 流失败详情、#83 目录 TLS 重试、#70 空 resolved URL 回退、#93 fixed cacheBuffer 等。Electron 版已有缓存 LOD、剪贴板 512 限制、流超时等，本次补齐台标代理、缩放国界线宽、失败原因、镜像重试与无障碍样式。
- **实现**：
  - 新增 `artwork-proxy.js` 与 `/artwork` 路由、preload `artworkUrl`、渲染层 `artworkSrc()` 与 CSP 收紧；SSRF 校验覆盖每跳 DNS 固定、重定向上限、超时/大小/尺寸/格式。
  - `package.json` 模型下沉到 `build.win.extraResources`，workflow 的 Linux/macOS 任务跳过 `model:fetch`；Linux/macOS 包体从约 360–375MB 降至 119–128MB。
  - `subtitle.js` 新增 `testExternalAsr()`（`transcribeExternalPcm` 支持超时参数），`main.js`/`preload.js` 新增 `subtitle:test-asr`/`subtitleTestAsr`，字幕设置外置 ASR 区新增测试按钮与结果区。
  - `describeMediaError`/收音机舞台错误提示、Radio Browser 镜像每镜像 3 次重试、空 `url_resolved` 回退原 URL、焦点/减少动画/ARIA 改善；`core.js` 版本动态读取；修复 `package-lock.json`。
- **验证**：Node `node --test` 86 pass / 0 fail（新增 `tests/artwork-proxy.test.js` 5 条）；源码/`win-unpacked` Electron 探针代理台标 200/26259 bytes、Image 288×288、SSRF 403、ASR 测试按钮存在；Linux AppImage headless 探针 `version=1.5.0`、`radioCount=500`、代理台标加载、SSRF 403、无模型目录；macOS 两 zip 完整性与结构检查通过。
- **遗留/下一步**：Linux/macOS 实时字幕需 WebAudio 采集架构；自定义 M3U/EPG、睡眠定时、安装包签名、CI 自动化仍待后续排期；`vendor-src/` 1.3.x 测试遗留未删除。

## 阶段二十：1.6.0 — Linux/macOS 实验性外置 ASR 采集、自动 CI 与高对比主题（2026-12-25）

- **背景**：2026-12-25 上游巡检日报给出 P0–P2 改进建议，用户确认“改进建议可以执行”；本轮按推荐的 P1 范围实施：跨平台字幕最小组件、CI 自动测试、高对比主题/可访问性，不扩展到 P2。
- **实现**：
  - `subtitle.js` 新增 `crossPlatformCapture` 配置项（默认关闭）、`isLocalAsrSupported()` 与 `getSubtitleCaptureAvailability()`；非 Windows 强制外置 ASR，不启动本地模型，未开启/未配置时返回中文引导错误，配置后状态就绪。
  - `main.js` 为 Linux 添加 `PulseaudioLoopbackForScreenShare`、为 macOS 添加 `ScreenCaptureKitAudio,ScreenCaptureKitStreamPickerSonoma` 特性；`configureDisplayMedia` 仅在 Windows 或实验开关开启时允许系统音频 loopback；`preload.js` 全平台暴露字幕设置；`renderer/app.js`/`index.html` 增加实验开关 UI、禁用内置引擎选项、失败提示与 AudioContext 采样率回退。
  - 新增 `.github/workflows/ci.yml`（三系统 Node 22：`npm ci` + `lint:syntax` + `test`）；`package.json` 增加 `lint:syntax` 并升至 1.6.0；新增 `tests/subtitle-platform.test.js`。
  - 新增第 7 套主题 `contrast`（黑底白字 `#ffe14d` 强调、3px 黄色焦点环）；帮助页补充 Tab/Shift+Tab 与 Enter/Space 说明。
- **验证**：Windows Node 22 90 pass / 0 fail；Linux Docker `node:22-slim` 89 pass / 0 fail / 1 skipped；Windows 源码探针与 Linux AppImage headless 探针通过（详见 `04-testing-and-release.md` 第 9 节）；macOS 两 zip 含 1.6.0 代码且无模型；截图 `linux-1.6.0-headless.png` 目视确认跨平台开关/状态正常。
- **遗留/下一步**：Linux/macOS 采集仍需真实 PulseAudio/PipeWire loopback 与 macOS 13+ 设备实测；P2 项（`app.js` 拆分、EPG/自定义 M3U、翻译 429 重试/导出校对、电台检测原因/拨测、多列表/多画面、代码签名）待后续排期；本版为本地候选，等待验收后再提交/推送/发布。

## 阶段二十一：1.7.0 — 多语言翻译、Edge TTS 朗读、自定义 M3U/EPG/拨测与模块化（2026-12-25）

- **背景**：用户确认 1.7.0 方案“按你的建议来，1 没问题理解正确，暂时不实现的写 TODO，动手前先 handoff 收尾”；在 1.6.0 候选基础上实施全部 P2 与新增翻译/TTS 需求，同时把 3B 延迟同步、多画面、签名公证、真实系统采集实测与临时文件清理登记为 TODO。
- **实现**：`renderer/app.js` 拆出 `tv-utils.js`、`tts-player.js`、`library-tools.js`；`subtitle.js` 增加 10 种目标语言与 429/503 重试；新增 `tts-engine.js`（Edge TTS + Sec-MS-GEC v2 token）、`tts-cache-store.js`、`renderer/tts-player.js` 以及主进程/预加载 TTS IPC、试听、语料缓存、字幕历史编辑器与 WebVTT；新增 `stream-probe.js`（SSRF 安全拨测与 M3U/EPG 拉取）、`epg:fetch`、M3U/XMLTV 解析、自定义频道/EPG 状态持久化、标题栏「源」面板与播放器 EPG 行；列表滚动改为 rAF 节流 + 窗口复用；`package.json` 升至 1.7.0 并补全 `build.files`/`lint:syntax`。
- **验证**：Windows `npm test` 103 pass / 0 fail、`lint:syntax` 通过；Linux Docker `node:22-slim` 102 pass / 0 fail / 1 skipped；源码与打包版 Windows Electron 探针通过（version=1.7.0、M3U/EPG/拨测/10 语言/TTS 试听 22032 bytes/历史编辑器/无异常）；Linux AppImage `app.asar` 含 6 个新增模块、无模型目录、headless 探针通过；macOS x64/arm64 zip Info.plist=1.7.0、app.asar 含新模块与 `ws` 依赖。截图 `verify-1.7.0-custom-source.png`、`verify-1.7.0-subtitle-tts.png` 目视正常。
- **产物**：`release-1.7.0/` 四平台包（Windows 427,158,785 `CF02F72F…EC3253`；Linux 128,442,463 `237182C4…4BC4E11C`；macOS x64 123,724,095 `C40BD715…D72BE01`；macOS arm64 119,573,259 `D0841FF7…09F0F72E`），详见 `releases/v1.7.0.md`。
- **状态/下一步**：本地候选版，尚未提交 git、未推送、未发 GitHub Release；TODO 保持：3B 延迟播出同步、2×2 多画面、代码签名/公证、真实 Linux/macOS 系统音频采集实测、经授权的临时文件清理。

## 阶段二十二：1.7.1 — 播报小开关门控、重复词不重复读、原声归零、系统本地 TTS 与跟读提速（2026-12-25）

- **背景**：用户反馈 TTS 跟不上、重复词语被重复朗读、希望调节并一键归零原声音量、播报需与字幕/翻译一致做成小开关且必须字幕+翻译开启后才可开启，并询问系统本地 TTS 音色与速度。
- **实现**：PIP 新增 `播报 开/关` 门控小开关；`collapseRepeatedSpeech` 折叠重复词/短语（保留中文叠词）；字幕设置新增原声音量滑块与「原声 0」、播放器控制栏新增 `0` 按钮；TTS 队列改 latest-wins 1 条并允许播报中节流预取；新增系统本地 `speechSynthesis` 引擎与音色列表/试听；`subtitle.js` 强制翻译关闭时 `ttsEnabled=false`。
- **验证**：Windows `npm test` 107 pass / 0 fail，Linux Docker 106 pass / 0 fail / 1 skipped；源码与打包版 Windows 探针 `version=1.7.1`、门控切换/断开自动停播/原声 35%→0%→65%/系统本地音色 3 个（Huihui/Kangkang/Yaoyao）与试听成功/保存持久化全部通过，`exceptions=[]`；Linux AppImage 与 macOS x64/arm64 asar 版本 1.7.1、含新字段、无模型，macOS Info.plist=1.7.1。
- **产物**：`release-1.7.1/` 四平台包（Windows 427,164,264 `0654898E…61FD25B`；Linux 128,446,601 `859A421E…5F76E66`；macOS x64 123,729,234 `EB2BAAEA…F97D059`；macOS arm64 119,578,398 `E1B33B2D…CC58CC9`）。
- **状态/下一步**：本地候选版，未提交/未推送/未发布；流式首包边合成边播列为后续 TTS 延迟 TODO，其余 TODO 保持。

## 阶段二十三：1.7.2 — 修复 Whisper 误判语种导致原始语言字幕消失（2026-12-25）

- **背景**：用户截图显示悬浮字幕窗只出现「小冬點的第伍」「我們知成熊子俗的太陽無下」两行不通顺中文，反馈「原始语言字幕丢了」。查 `subtitle.log` 与 `translation-cache.sqlite`：12:52:33/12:52:38 两条 Whisper 输出 `lang=zh`（6/12 字），翻译缓存无新增，确认为 Whisper base 将日语误判为 zh，首句锁定 `sessionLanguage=zh` 后持续误转写，再被 `isTargetPassThrough` 当作中文直通，悬浮窗去重隐藏原文。
- **实现**：`subtitle.js` 新增 `shouldUseSenseLanguageFallback`；Whisper 自动语种检测为 zh 且同段 PCM 的 SenseVoice 得到 `ja/ko/en/yue` 有效文本时改用 SenseVoice 文本与语言，正常进入翻译；`sessionLanguage` 只在交叉纠正后或 `confidence >= 1.5` 时锁定；日志补充纠偏信息；新增 1 条单测。
- **验证**：Windows `npm test` 108 pass / 0 fail，Linux Docker 107 pass / 0 fail / 1 skipped；`test_wavs_ja.wav` 在 Electron 中实测 SenseVoice 返回 `language=ja`；Windows 源码与打包版探针 `version=1.7.2`、`failures=[]`、`exceptions=[]`；Linux/macOS asar 含 `shouldUseSenseLanguageFallback`、无模型；macOS Info.plist=1.7.2。
- **产物**：`release-1.7.2/` 四平台包（Windows 427,164,847 `86399AC9…AFABA1AF`；Linux 128,446,585 `719C2EF2…ABC38501`；macOS x64 123,729,798 `1064796E…0FB1D00`；macOS arm64 119,578,962 `FC31D190…4FC8F0321`）。
- **状态/下一步**：本地候选版，未提交/未推送/未发布；后续 TODO 保持（流式 TTS、3B 延迟同步、2×2 多画面、签名/公证、真实 Linux/macOS 采集实测等）。

## 阶段二十四：1.8.0 — 安全加固、源健康度、EPG 自动刷新、看门狗、双细节地图与可访问性（2026-12-26）
- **背景**：2026-12-26「TV Atlas 每日上游与同类项目巡检」日报提出 P0 安全加固、P1 可靠性/字幕闭环、P2 地图/可访问性/CI；用户回复「按建议优化」。本轮落地其中不依赖真机验收的部分。
- **安全（P0）**：流式限长读取播放列表/拨测文本/外置 ASR 响应；补保留网段与 IPv6/NAT64 拒绝；XMLTV 拒绝 DTD/ENTITY、M3U/XMLTV 输入上限；安全响应头；Edge TTS WS/音频上限；`overrides` 修复 sharp/tar 3 个 high 漏洞（生产依赖 audit 0）。
- **可靠性（P1）**：新增源健康度模块（2 次失败进 30 分钟→24 小时→7 天阶梯冷却、成功恢复、最多 500 条、持久化、上一台/下一台跳过冷却、列表冷却标记、弹窗重置）；EPG 状态机 + 立即刷新 + 1 小时自动刷新；ASR worker 超时强制重启（5 分钟最多 3 次）；TTS 播放超时自动跳过。
- **体验/可访问性（P2）**：吸收上游 `c559a6e` 双细节地图（各 177 features）；界面字号 100/115/130%；列表可聚焦与 `aria-activedescendant`、搜索 `aria-label`；外置 ASR 协议说明。
- **CI/测试**：新增 `tools/electron-smoke.js` 与 `audit` job；新增 `tests/v180-features.test.js` 8 条。Windows 116 pass / 0 fail；Linux Docker 115 pass / 0 fail / 1 skipped；Windows 源码/打包版探针与 UI 探针通过；Linux/macOS asar 815 文件无模型、macOS Info.plist=1.8.0。
- **产物**：`release-1.8.0/` 四平台包（Windows 427,725,316 `106B8C04…385D88FC`；Linux 145,379,945 `39ACA8F6…148905071`；macOS x64 139,910,123 `0FD1C2FC…F9EFCDBC`；macOS arm64 135,759,287 `366FCF1B…DD450B2`）。
- **状态/下一步**：本地候选版，未提交/未推送/未发布。Linux/macOS 包因 sharp 0.35.6 原生 libvips 增大约 12–17MB，记 TODO 评估裁剪；DNS pinning TOCTOU、Linux/macOS 按需模型下载与真机采集验收、TTS 流式首包与延迟基准、2×2 多画面、打包冒烟、签名/公证与临时文件清理均保留 TODO。

## 阶段二十五：1.9.0 — URL 凭据脱敏、按主机限流/退避与 DNS pinning 收尾（2026-12-27）
- **背景**：2026-12-27「TV Atlas 每日上游与同类项目巡检」日报建议 P1 优先做 URL 凭据脱敏与按主机限流，并把 DNS pinning 收尾单独补兼容性用例；用户回复「按你的建议更新」。
- **URL 凭据脱敏**：新增共享模块 `renderer/url-safety.js`（`redactUrl`/`redactText`），状态行、错误、EPG 状态、拨测结果、最终重定向地址、导入来源标签、调试快照与诊断 JSON 全部隐藏 userinfo、查询参数与 hash；主进程调试 console 日志接入脱敏；可编辑输入框与持久化地址保留原值。自定义源弹窗新增「复制脱敏诊断信息」按钮与提示行。
- **按主机限流/退避**：新增 `network-guard.js`（每主机并发/间隔/冷却队列、`Retry-After` 解析、`pinnedRequest`）。流拨测/EPG 每主机 2 并发、250ms 间隔，429/503 最多重试 2 次并冷却；`/stream` 中继每主机 6 并发，429/503 仅冷却不重试；UA 更新为 `TV-Atlas/1.9`。
- **DNS pinning**：`assertPublicHost` 与 `resolvePublicHost` 返回规范化地址列表，`pinnedRequest` 用自定义 `lookup` 固定 TCP 连接地址；重定向逐跳重新校验（最多 4 跳）；保留桌面 VPN fake-IP 放行；固定请求使用 HTTP/1.1 独立连接与 identity 编码。
- **测试/验证**：新增 `tests/v190-features.test.js` 6 条；修复 v180 XMLTV 单测日期硬编码。Windows 122 pass / 0 fail、lint 通过、生产依赖 audit 0；Linux Docker 121 pass / 0 fail / 1 skipped；Windows 源码/打包版 Electron 探针与 `probe-1.9.0-ui.js` 通过（leak=false）；三份 Linux/macOS `app.asar` 817 文件、版本 1.9.0、含新模块、无字幕模型，macOS `Info.plist=1.9.0` 且 zip 完整。
- **产物**：`release-1.9.0/` 四平台包（Windows 427,730,190 `8661DEC4…EB01E4B`；Linux 145,384,042 `AD9CD9FF…FA2C6EA7`；macOS x64 139,915,181 `BFA65933…C5DA161B`；macOS arm64 135,764,345 `D1EC6EC9…E88FC8AC`），详见 `releases/v1.9.0.md`。
- **状态/下一步**：本地候选版，未提交/未推送/未发布；远端旧构建目录与 `node:22-slim` 镜像清理待用户确认；Linux/macOS 按需模型下载、TTS 流式首包/延迟基准、2×2 多画面、字幕样式预览、打包冒烟、签名/公证与体积裁剪保留 TODO。
