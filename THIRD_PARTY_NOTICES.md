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
- **地图数据**：`renderer/assets/countries.json` 衍生自 Natural Earth 1:110m Admin 0 Countries 数据（公共领域，https://www.naturalearthdata.com/）。详见 [`renderer/assets/NOTICE.md`](renderer/assets/NOTICE.md)。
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
| Whisper base ONNX 模型（onnx-community/whisper-base） | 本地语音识别 | Apache-2.0（转换自 openai/whisper-base，模型卡标注 Apache-2.0） |

Whisper 模型文件不提交到 Git 仓库，可通过 `npm run model:fetch` 下载到本地。若分发包含该模型的二进制安装包，请一并附上相应许可文本。

## 4. 免责声明

本项目按 MIT 许可“按原样”提供，不附带任何明示或默示担保。直播源由第三方提供，可能因地区限制、版权或网络原因不可用；使用本项目时请遵守当地法律法规及内容提供方的条款。