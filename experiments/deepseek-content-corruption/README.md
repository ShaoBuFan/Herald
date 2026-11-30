# deepseek-content-corruption —— deepseek-flash content 污染探针

**一句话**：复现 `deepseek-flash` 在短问候回复上把内部通道文本拼进 `content` 的最小脚本。结论与研究记录在 [`../../docs/research/deepseek-flash-content-corruption.md`](../../docs/research/deepseek-flash-content-corruption.md)。

## 是什么

`probe.py` 向 `https://api.deepseek.com/chat/completions` 发一次请求：

- 模型 `deepseek-flash`，`stream: false`
- system `You are a helpful assistant` + user `Hello`
- 附带 `reasoning_effort: "high"` 与 `thinking: {"type": "enabled"}`（这两项对复现不是必要条件，见研究文档 §三）

拿回后原样打印 JSON。研究文档记录的现象是：`content` 与 `reasoning_content` 会以约 50% 的概率被插入异物（`###`、`# 404 Not Found`、`<ds_safety>` 等），`deepseek-v4-pro` 未复现。

## 怎么跑

```sh
cd experiments/deepseek-content-corruption
pip install requests          # 本实验唯一的第三方依赖
# 方式一：环境变量
export DEEPSEEK_API_KEY=...
# 方式二：同目录 .env（已被根 .gitignore 忽略）
python probe.py
```

不带参数、不写文件、没有 `main()` 保护——它是一次性探针，不是工具。

## 为什么放在实验室而不是正式工程

- 它不产出任何 Herald 要复用的代码，只产出**证据**；
- 它违反了本仓库「Python 零第三方依赖」的约定（用了 `requests`），这条在正式工程里不成立，在实验室里可以接受；
- 按 [`../README.md`](../README.md) 的约定，实验区可整体删除。

## 删除条件

研究文档的结论被推翻（例如该污染不再复现），且没有继续追踪服务端行为的需要时，连同本目录一起删。**研究文档里的样本与研究判断不依赖本目录存活**——脚本只有 40 行，随时可重写。
