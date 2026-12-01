# experiments —— 实验室

本目录放**可整体删除**的实验。每个实验是一个自包含的小目录，有自己的 README、自己的约定、自己的删除条件。

与 `archive/` 里那两个实现的区别：它们是历史阶段产物、只读保留；这里的实验只为回答一个具体问题，答完就删。

## 现有实验

| 实验 | 回答什么问题 | 状态 | 入口 |
|---|---|---|---|
| [`python-api-basics/`](python-api-basics/README.md) | 用 Python 直接调大模型 API，最少需要知道什么？从发第一个请求、看懂响应 JSON 开始 | 进行中（作者学习实验，代码由作者自写；在 `spike/python-basics` 分支上推进） | 该目录 README |
| [`text-protocol/`](text-protocol/README.md) | 只有 `[{role, content}]` 的 API 能否跑起 agent？难点是否只在格式定义与解析兜底 | 进行中（M0 完成） | 该目录 README |
| [`deepseek-content-corruption/`](deepseek-content-corruption/README.md) | `deepseek-flash` 的 `content` 污染是否可复现、触发条件是什么 | 已产出证据（研究文档在 `docs/research/`） | 该目录 README |

## 约定

- **每个实验自包含**：依赖、测试、配置都不跨目录借用。
- **可整体删除**：删除一个实验不需要动仓库其它部分；如果其它文档引用了它的结论，引用的是 `docs/research/` 里的研究，不是实验目录本身。
- **允许与正式工程不同**：`text-protocol` 用 Node 原生 TS 剥离与 `.ts` 后缀导入；`deepseek-content-corruption` 用 Python + `requests`。这些差异在各自 README 里声明，不外溢。
- **结论归 `docs/decisions/`**：实验本身不写决策，只产出证据。
- 本目录不接入任何 workspace，不参与正式工程的构建与测试。

## 命名约定

实验区文件乱不乱，取决于**角色有没有写进名字**。新建实验时按下面五条来：

1. **目录**：`<主题>-<类型>`，小写英文 + 连字符，**不编号**。编号只留给 `archive/` 这种只增不减的层；实验随时会删，编号会留洞。
2. **文档**：一律小写连字符（`format.md` / `readme` 除外）；全大写只保留 `README.md`。历史上 `FORMAT.md` / `PROMPT.md` / `EXAMPLE.md` 已改小写。
3. **代码**：跟语言生态走——TS 用 kebab-case，Python 用 snake_case；测试按各自默认（`*.test.ts` 归 `tests/`，`test_*.py` 与源码同目录）。同一实验内不混用另一套，但**不强行跨语言统一**。
4. **数据**：`<来源>-<任务>[-<运行标识>].<扩展名>`。原始（`raw/`、`transcripts/`）与派生（`derived/`）分目录；派生物要么能说明生成脚本，要么在 README 里明标"冻结快照"。
5. **脚本**：动词-名词（`collect-corpus.ts`）。入口不要叫 `core.py` / `main.py` 这种无信息名——叫 `probe.py` 比叫 `core.py` 好，因为前者回答了"它是干什么的"。

判断一个名字是否合格，只问一句：**只看名字，能不能知道它是什么、属于原始还是派生、被谁产生。** 三条答不上来就改名。
