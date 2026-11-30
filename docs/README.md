# docs

本目录是 Herald 项目的主要工作区。

## 为什么以文档为主

项目目标不是产出可运行的代码，而是理解 agent harness 的设计取舍（详见[项目说明](../README.md)）。工作重心因此落在设计与推演上，代码是实现和验证的手段。

可预见的一段时间内，本目录的内容量将超过代码。

## 文档类型

本目录按**从原始到固化**排成四层。上下游关系是单向的：笔记 → 研究 → 决策，引用贯穿其中。

| 层 | 目录 | 谁写 | 内容 |
|---|---|---|---|
| 笔记 | `notes/` | **只有作者** | 读论文的现场记录。未整理、可能有错、自相矛盾是正常的 |
| 研究 | [`research/`](research/) | 作者与 AI 共同 | 从笔记提炼出的对照研究：事实、证据、判断（方案选择归 decisions） |
| 引用 | [`ref/`](ref/) | 参考件 | 论文原件与原文引语抄本。可追溯，不加工 |
| 决策 | [`decisions/`](decisions/) | 结论由作者定 | 已定型的决策 |

- **决策记录**（[`decisions/`](decisions/)）—— 每份包含四项：问题、所选方案、被否决的方案、代价。模板见 [`0000-template.md`](decisions/0000-template.md)；**尚未定型的决策点**（含证据位置）见 [`decisions/README.md`](decisions/README.md) 的待决清单。
- **对照研究**（[`research/`](research/)）—— 文件清单与阅读顺序见 [`research/README.md`](research/README.md)。
- **原件与引语**（[`ref/`](ref/)）—— 论文 PDF **不入 git**（第三方版权、体积大、可按清单重新下载）；引语抄本入库（当前尚未建立，见其 README）。见 [`ref/README.md`](ref/README.md)。
- **笔记**（`notes/`）—— **AI 不在此目录写入任何内容**（见 [`../AGENTS.md`](../AGENTS.md) 第 2.6 节）。目录尚未建立，等作者产出第一篇笔记时再建。

`research/` 与 `decisions/` 的边界：前者写**事实与判断**，后者写**选择与代价**。研究文档里的「对 Herald 的直接含义」是设计输入，不是决策——它们被编进待决清单，等作者定夺。

## 目录一览

```text
docs/
├─ README.md                    本文件：分层与约定
├─ repo-architecture.excalidraw 仓库总架构图（2026-11-22 快照，待重绘）
├─ decisions/                   决策层：ADR 模板 + 待决清单（尚无成文 ADR）
├─ ref/                         引用层：论文 PDF（不入 git）+ 引语抄本（尚未建立）
└─ research/                    研究层：正文 + 索引
```

**文件清单不在本页维护。** 每一层的具体文件、阅读顺序与证据层级，以该目录的 `README.md` 为唯一真相——本页只负责层与职责。此前本页维护过一份穷举清单，三次新增研究后全部过期，故废止。

## 约定

- 语言：中文。
- 文件名：小写英文加连字符，例如 `session-log-design.md`。
- 决策记录按顺序编号：`0001-xxx.md`。预留编号见 [`decisions/README.md`](decisions/README.md)，定稿时不要重复占用。
- 每个可进入的子目录都有 `README.md` 说明自己的内容与阅读顺序。
