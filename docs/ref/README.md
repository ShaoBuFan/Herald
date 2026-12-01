# ref —— 论文原件与引语抄本

本目录放两样东西：调研时用到的论文 PDF，以及从它们里面摘出的**原文引语抄本**。

## 主从关系（重要）

> **PDF 是唯一真相，引语是它的抄本。**

由此推出两条硬规则：

1. **引语必须带版本号。** 引文与页码只在特定版本上成立（见下节「为什么固定版本号」）。引语后面的出处要写成 `docs/ref/2210.03629v3.pdf` §3.2 这样的形式。
2. **引语只允许有一个位置，就是这里。** `docs/research/` 里引用它，不复制它。同一句引语出现在两处，迟早会不一致。

## 谁写引语

**引语进 `ref/` 的前提：作者在阅读时把它标记出来了。**

**AI 不主动往这里放引语。** 判断「哪句原文重要」是阅读理解的一部分，属于 `docs/notes/` 该做的判断，不是参考件该做的。AI 在这里能做的只有一件事：

> **把作者已标记的引语，逐字回原文核准，并规范化出处格式。**

核准的意思是回 PDF 逐字比对，而不是从提取出的文本里复制——`pdftotext` 会改掉排版、花体字和连字符，详见本文末尾。

## PDF 不入 git

PDF 是第三方版权材料，体积大且可重新下载，入库只会让仓库膨胀（见根目录 `.gitignore`）。**引语抄本是 Markdown，入库。**

收录内容与下载命令见下。`docs/research/` 引用本目录文件时，写作 `docs/ref/<文件名>`。

> 依赖图、推荐阅读顺序、以及**尚未取到 PDF 的 8 篇清单**见 [`../research/paper-reading-map.md`](../research/paper-reading-map.md)。

## 当前状态（2026-11-30）

目录里目前**只有 7 篇 PDF，没有任何引语抄本**。上面两节描述的是目标状态，不是现状：

- `docs/research/react-prehistory.md` 至少 14 处、`codex-pi-architecture.md` 3 处直接内嵌了英文原文块引用，尚未按"引语只允许有一个位置"的规则迁到这里；
- 是否迁移、迁哪些，属于"哪句原文重要"的阅读判断，归作者（见上节「谁写引语」），AI 不代劳。

在作者决定之前，research 里的内嵌引语照常引用、不要复制扩散；本目录继续只承担 PDF 清单。

## 当前收录

| 文件名 | 论文 | 版本 | 来源 | 被哪篇研究引用 |
|---|---|---|---|---|
| `2210.03629v3.pdf` | ReAct: Synergizing Reasoning and Acting in Language Models | v3（ICLR 2023 camera ready，2023-03-10） | https://arxiv.org/abs/2210.03629v3 | 两篇都依赖它 |
| `2204.01691v2.pdf` | Do As I Can, Not As I Say: Grounding Language in Robotic Affordances (SayCan) | v2（2022-08-16） | https://arxiv.org/abs/2204.01691v2 | [`react-prehistory.md`](../research/react-prehistory.md) §4.2、§5.3 |
| `2112.09332v3.pdf` | WebGPT: Browser-assisted question-answering with human feedback | v3（2022-06-01） | https://arxiv.org/abs/2112.09332v3 | [`react-prehistory.md`](../research/react-prehistory.md) §4.1、§5.1 |
| `2201.11903v6.pdf` | Chain-of-Thought Prompting Elicits Reasoning in Large Language Models | v6（2023-01-10） | https://arxiv.org/abs/2201.11903v6 | [`react-prehistory.md`](../research/react-prehistory.md) §2.2 |
| `2203.11171v4.pdf` | Self-Consistency Improves Chain of Thought Reasoning in Language Models | v4（ICLR 2023 camera ready，2023-03-07） | https://arxiv.org/abs/2203.11171v4 | [`react-prehistory.md`](../research/react-prehistory.md) §2.3、§6 |
| `2207.05608v1.pdf` | Inner Monologue: Embodied Reasoning through Planning with Language Models | v1（2022-07-12，单版本） | https://arxiv.org/abs/2207.05608v1 | [`react-prehistory.md`](../research/react-prehistory.md) §1、§4.3、§6 |
| `2205.11916v4.pdf` | Large Language Models are Zero-Shot Reasoners | v4（2023-01-29） | https://arxiv.org/abs/2205.11916v4 | [`react-prehistory.md`](../research/react-prehistory.md) §2.6、§4、§7 |

## 为什么固定版本号

arXiv 的 v1 与最终版可能差很多（ReAct 的 v1 与 v3 页数就不同）。文档里写的引文与页码只在**特定版本**上成立，所以文件名保留版本号，正文引用时也带版本号。换版本时要重新核对引文。

## 重新下载

每条命令都带 `.pdf` 后缀，落盘文件名才能与上表一致，并落入根 `.gitignore` 的 `docs/ref/*.pdf` 规则（不带后缀会以无扩展名文件落盘，既对不上表，也逃出忽略规则）。

```powershell
cd docs/ref
curl.exe -LO https://arxiv.org/pdf/2210.03629v3.pdf
curl.exe -LO https://arxiv.org/pdf/2204.01691v2.pdf
curl.exe -LO https://arxiv.org/pdf/2112.09332v3.pdf
curl.exe -LO https://arxiv.org/pdf/2201.11903v6.pdf
curl.exe -LO https://arxiv.org/pdf/2203.11171v4.pdf
curl.exe -LO https://arxiv.org/pdf/2207.05608v1.pdf
curl.exe -LO https://arxiv.org/pdf/2205.11916v4.pdf
```

## 提取正文的文本

本机装了 TeX Live，`pdftotext` 可用（`F:\Tex\texlive\2023\bin\windows\pdftotext.exe`）。提取时加 `-layout` 保留排版，否则表格会散（输出路径按自己的临时目录改，下例是 Git Bash 写法）：

```bash
pdftotext -layout docs/ref/2210.03629v3.pdf /tmp/react.txt
```

注意两点：`pdftotext` 会把 ICLR 页眉页脚插进正文中间（搜索时可能被它挡住）；数学符号与花体字可能被解成错乱字符（ReAct 附录 A.2 就出现了这种情况）。**引语以 PDF 原文为准，不要直接引提取出来的文本。**
