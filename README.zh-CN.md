<p align="center"><img src="docs/assets/github/hero.svg" width="100%" alt="Enlumor：读得深入，想得更远。发光书页品牌横幅。" /></p>

# Enlumor

**让阅读安静一点，让思考延续下去。**

**论文读不进去？Enlumor 带你一段一段读懂。**

本地优先的 Windows PDF 阅读器。打开一篇论文，问它问题，或者直接说"带我读懂这篇"：回答会一步一步把你带到原文对应的地方，每一处引用都由程序核对过，逐字存在于原文。[English](README.md)

<!-- TODO(作者)：演示视频或由它截出的动图放这里（G1，计划 12-24）。 -->

**[下载 0.2.0 测试版](https://github.com/wolassaaa/Enlumor/releases)**（Windows，解压即用，不用另装 Python，不用注册）。安装包没有代码签名，第一次运行时点「更多信息」→「仍要运行」。

### 三步开始提问

1. 在 DeepSeek 开放平台注册，充值少量金额，在「API Keys」页面创建一个密钥。
2. 打开 Enlumor 右上角的「模型设置」，服务商选 **DeepSeek**，粘贴密钥，点「保存并测试」。测试只发一句固定的短句，不发论文。
3. 打开论文，点「Surfing」，确认发送范围，提问。

费用由你和 DeepSeek 直接结算，Enlumor 不经手，也不收任何数据。

### 靠不靠谱

<!-- TODO(C2)：成绩表跑完后填这里：提交号、28 题、默认思考和关闭思考各 3 次的通过率，每条结果带运行清单。 -->

| 题集 | 题数 | 通过（默认思考） | 通过（关闭思考） |
| --- | --- | --- | --- |
| 待测 | 28 | — | — |

限制：只用 DeepSeek 的真实密钥测过；其他服务商只做过模拟测试。只承诺约 50 页以内的论文。扫描版 PDF（没有文字层）用不了 Surfing。

### 除了带读

选中一段文字，可以翻译、讲简单、解释，或者带着这段去问 Surfing；也可以复制"原文 + 出处"做引用。这些都只发你选中的文字，第一次用之前先给你看要发什么。

## 先把阅读做好

普通阅读不需要账户、云服务或 API Key。你可以搜索、跳页、缩放、旋转，使用标签页和缩略图；通过高亮、下划线、删除线、便签、箭头与画笔留下想法。批注和阅读位置保存在本地 SQLite 工作区，支持撤销、重做与恢复。

批注可以导出为**独立的 PDF**，原文件不被覆盖。Windows 发布包内置 PDF 处理程序，无需另装 Python。

<img src="docs/assets/github/reader-windows-0.1.15.png" width="100%" alt="Windows 0.1.15 真实运行界面：演示PDF、正文高亮和右侧已保存批注。" />

*截图来自 Windows 0.1.15 发布验证，使用自建演示 PDF；不是生成的界面、用户测试或真实 AI 回答。保留该版本当时的界面标识。*

## AI 是选择，不是门票

- **自带密钥（BYOK）**：你选服务商、填密钥，并向服务商支付推理费用。
- **发送什么，写在一处**：你确认之后，Surfing 发送论文的全部提取文字；能看图的模型回答时还可能收到它要看的整页图片，每次回答最多 3 页；只读文字的模型收不到任何图片。PDF 文件本身不上传。
- **保留主动权**：暂停、取消、手动接管、回到原文；对取消和过期响应设置隔离。
- **测试边界如实写**：本地契约和模拟服务测试不等于每家厂商的真实密钥实测，配置细节见[接口兼容矩阵](https://github.com/wolassaaa/Enlumor/blob/archive/evidence-2026-12-11/docs/archive/API-COMPATIBILITY.md)。

长远愿景是理解并延伸用户思考的认知伙伴。持久思维模型、跨文献研究记忆是方向，不是已经实现的能力。

## 启动与开发

普通用户请用上面的下载链接。开发仓库中的 `启动 Enlumor.cmd` 跟随 `release/latest.json` 指向的本地构建。

从源码构建需要 Windows、Node.js 24+、Python 3.10+，首次安装需要网络：

```powershell
git clone https://github.com/wolassaaa/Enlumor.git
cd Enlumor
.\setup.ps1
npm start
```

开发使用 `npm run dev`；修改主进程后重启开发命令。

```powershell
npm run typecheck
npm test
npm run test:python
npm run test:e2e
```

`npm run release:verified` 在暂存包通过功能和性能门禁后才更新发布指针。历史测试数量与性能结果只对应记录时的环境和样本，不作为普遍性能保证。

## 当前边界与许可

不打开加密 PDF；扫描页可读，但不提供 OCR、文字选择或搜索。不做白板或完整绘画软件，不覆盖原 PDF 内容。macOS 尚未完成构建验收；iPad 需要独立客户端。前台响应是工程目标，不承诺所有电脑和文档都零延迟。

项目坚持开源方向，不以强制订阅为前提；普通阅读与可选 AI 分开。本项目采用 [GNU AGPL v3.0 或更新版本](LICENSE)：任何人都可以使用、研究、修改和分享；分发修改版，或把修改版放到网上给别人用时，必须以同样的许可公开源代码。导出批注用到的 PyMuPDF 同样是 AGPL 许可，其他依赖是 MIT 或 Apache-2.0。

## 继续了解

[功能交付清单](https://github.com/wolassaaa/Enlumor/blob/archive/evidence-2026-12-11/docs/archive/FEATURES.md) · [实现记录](https://github.com/wolassaaa/Enlumor/blob/archive/evidence-2026-12-11/docs/archive/IMPLEMENTATION.md) · [Review 节奏](https://github.com/wolassaaa/Enlumor/blob/archive/evidence-2026-12-11/docs/archive/REVIEW-CADENCE.md) · [归档开发说明](docs/DEVELOPMENT_NOTES.zh-CN.md)

反馈请描述可复现的阅读任务、应用版本和预期行为；不要公开密钥或私有文档。
