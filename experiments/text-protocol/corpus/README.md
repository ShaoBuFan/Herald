# 语料（corpus）

存放真实模型返回的原始文本，供离线测试 parser 与失败分类使用。

## 约定

- **原始输出不改写**。解析失败的那条同样保留，它就是最有价值的测试样本。
- 文件名：`raw/<YYYYMMDD-HHMMSS>-<model>-<tag>.json`，由采集脚本自动生成。
- 采集：`node scripts/collect-corpus.ts --messages <file> --tag <tag>`（需要 `DEEPSEEK_API_KEY`）。
- 不记录 API key；messages 里不要放敏感内容（语料会入库）。
- 建议入库：parser 的测试要能离线跑，语料就是它的输入。

## transcripts/

agent 循环的完整原始日志（JSONL）：每一步发给模型的 messages、模型原文、工具结果、判别结果、统计。
由 `python/mini_agent.py --transcript <path>` 生成，记录格式见 [`python/README.md`](../python/README.md)。

命名：`transcripts/<model>-<tag>.jsonl`。同一模型同一任务多次运行时加 `-<run>` 区分（如 `deepseek-chat-task-01-2.jsonl`）；时间戳不强制，只在需要按时间排序时加。

## derived/

从 `transcripts/` 渲染出来的**可读视图**，方便人读，不是原始数据。

- 现有 `deepseek-chat-task-01.txt` 是冻结快照：仓库里没有对应的渲染脚本，重新生成需要先补一个 renderer。
- 派生文件不参与测试；测试只读 `transcripts/*.jsonl` 与 `prompts/*.md`。
- 新派生文件与源文件同名、换扩展名，一一对应；不要只改派生文件的内容。

## prompts/

一条任务一个文件，放在 `prompts/` 下。支持两种格式：

### 分段格式（推荐，好写 diff）

```text
# task-01：多动作（两个独立读取）

=== system ===
（system prompt 全文）
=== user ===
（用户任务）
```

分隔行必须独占一行，精确匹配 `=== system ===` / `=== user ===`。由 `ts/prompt-file.ts` 解析。

### JSON 数组

```json
[
  { "role": "system", "content": "..." },
  { "role": "user", "content": "..." }
]
```

## 已有样例

- `prompts/task-01.md`：多动作（同时读 README 和 AGENTS.md）
- `prompts/task-02.md`：依赖链（先列目录，再读 README）
- `prompts/task-03.md`：不需要工具（直接终答）

完整交互与失败分支见 [`protocol/example.md`](../protocol/example.md)。
