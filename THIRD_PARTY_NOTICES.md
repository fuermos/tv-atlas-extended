# 第三方许可、数据来源与致谢

本项目 **TV Atlas Extended** 是 [dincercelik/omarchy-tv-atlas](https://github.com/dincercelik/omarchy-tv-atlas) 的非官方增强移植版，基于原项目（MIT 许可）扩展出 Electron 跨平台桌面端、Docker Web 版以及 Windows 实时简体中文字幕。本项目与原作者、Radio Atlas 作者及 Famelack 均无关联，也不代表其背书。

## 1. 上游开源项目

| 项目 | 作者 | 许可 | 地址 |
| --- | --- | --- | --- |
| omarchy-tv-atlas（TV Atlas） | Dincer Celik | MIT | https://github.com/dincercelik/omarchy-tv-atlas |
| omarchy-radio-atlas（Radio Atlas，TV Atlas 的上游 fork） | Akshar Patel | MIT | https://github.com/AksharP5/omarchy-radio-atlas |

- 上游原始许可证全文保存在 [`LICENSE-upstream-MIT.txt`](LICENSE-upstream-MIT.txt)，未做修改。
- 本仓库整体（含我们的修改与新增代码）同样以 MIT 许可发布，完整文本见 [`LICENSE`](LICENSE)。
- 原项目的 `assets/NOTICE.md` 也保留了地图数据与国家搜索名称的说明。

## 2. 数据来源

- **频道目录**：[Famelack TV Dataset](https://github.com/famelack/famelack-data)（MIT）。
  - 该许可**不覆盖**数据集所指向的第三方直播流。本项目只链接公开的直播源，不托管、不再分发、不声称拥有任何直播流内容；直播流的可用性与版权归各自提供方所有。
- **地图数据**：`renderer/assets/countries.json`（1:50m 细节图层）与 `renderer/assets/countries-world.json`（1:110m 世界概览图层）衍生自 Natural Earth Admin 0 Countries 数据（公共领域，https://www.naturalearthdata.com/），双细节图层参考上游 TV Atlas 提交 `c559a6e`。详见 [`renderer/assets/NOTICE.md`](renderer/assets/NOTICE.md)。
- **国家搜索名称**：`renderer/assets/country-search.json` 的说明见 [`renderer/assets/NOTICE.md`](renderer/assets/NOTICE.md)（来源：Radio Browser 国家目录快照，并补充了 `countries.json` 标签及常用别名）。

## 3. 运行时与打包组件

以下组件随桌面版安装包或 Web 版运行时分发，其许可归各自项目所有：

| 组件 | 用途 | 许可 |
| --- | --- | --- |
| Electron | 桌面端运行时 | MIT |
| @huggingface/transformers | 本地 ONNX Whisper 推理封装 | Apache-2.0 |
| ONNX Runtime (onnxruntime-node) | ONNX 模型推理引擎 | MIT |
| sharp | 图像处理依赖 | Apache-2.0 |
| hls.js | 浏览器 HLS 播放 | Apache-2.0（许可全文见 `renderer/vendor/hls.LICENSE.txt`） |
| Whisper base ONNX 模型（onnx-community/whisper-base） | 本地语音识别（准确模式 / 多语言回退） | Apache-2.0（转换自 openai/whisper-base，模型卡标注 Apache-2.0） |
| sherpa-onnx / sherpa-onnx-node | 本地 SenseVoice 推理引擎（1.2.0+） | Apache-2.0（https://github.com/k2-fsa/sherpa-onnx） |
| ioredis | 可选 Redis 翻译缓存客户端（1.2.4+，仅 Redis 模式懒加载） | MIT（https://github.com/redis/ioredis） |
| mili-tts（v0.3.1 官方 SIMD WASM 运行时与 `suqing`/`linxi`/`luchuan` 精修音色资产） | TV Atlas 字幕朗读的离线内置 TTS（1.15.0+） | Apache-2.0（Copyright 2026 Kevin Zhou and contributors，https://github.com/kevinzhow/mili-tts；许可与第三方声明全文见 `mili-tts/LICENSE` 与 `mili-tts/NOTICE`；训练/声线涉及 AISHELL-3、Qwen3-TTS 等，详见 NOTICE） |
| SenseVoiceSmall 模型（sherpa-onnx 转换版 `sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17`） | 本地实时语音识别（中 / 英 / 日 / 韩 / 粤，1.2.0+） | 模型权重遵循 FunASR Model Open Source License Agreement v1.1（FunAudioLLM / SenseVoiceSmall 官方权重，Alibaba Group 版权所有）；ONNX 转换产物来自 https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17 |
| Smart Turn v3.2 ONNX 模型（`soniqo/Smart-Turn-v3.2-ONNX` int8；上游 `pipecat-ai/smart-turn-v3`） | 语义断句 / 句末完整度判断（1.2.8+） | BSD-2-Clause（许可全文见 [`licenses/Smart-Turn-BSD-2-Clause.txt`](licenses/Smart-Turn-BSD-2-Clause.txt)，并随模型打包到 `resources/smart-turn/models/LICENSE`；模型页 https://huggingface.co/soniqo/Smart-Turn-v3.2-ONNX，上游 https://github.com/pipecat-ai/smart-turn） |

Whisper、SenseVoice 与 Smart Turn 模型文件不提交到 Git 仓库，可通过 `npm run model:fetch` 下载到本地（分别使用 `npm run model:fetch:whisper`、`npm run model:fetch:sensevoice`、`npm run model:fetch:smart-turn`）。若分发包含模型的二进制安装包，请一并附上相应许可文本。

### SenseVoice / FunASR 模型许可说明

- SenseVoiceSmall 代码仓库（FunAudioLLM/SenseVoice）采用 MIT 许可，但**模型权重**单独遵循 [FunASR Model Open Source License Agreement v1.1](https://github.com/modelscope/FunASR/blob/main/MODEL_LICENSE)。本项目保留模型名称 `SenseVoiceSmall`，并注明来源为 FunAudioLLM / SenseVoice 与 FunASR（Alibaba Group），完整协议文本见 [`licenses/FunASR-MODEL_LICENSE.txt`](licenses/FunASR-MODEL_LICENSE.txt)。
- 官方说明确认：遵守该协议时允许商业使用；协议第 2.2 条要求注明出处、作者信息并保留相关模型名称。本项目的模型下载脚本会把协议文本一并放入模型目录，构建时随模型打包到 `resources/sensevoice/models/sense-voice/MODEL_LICENSE.txt`。
- 第三方转换产物（csukuangfj 的 sherpa-onnx 模型仓库）及其许可证信息请以对应模型卡为准；本项目未对模型权重进行再训练或修改，仅做 int8 ONNX 分发与推理调用。

## 4. 免责声明

本项目按 MIT 许可“按原样”提供，不附带任何明示或默示担保。直播源由第三方提供，可能因地区限制、版权或网络原因不可用；使用本项目时请遵守当地法律法规及内容提供方的条款。