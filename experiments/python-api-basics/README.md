# python-api-basics —— 从零学会用 Python 调大模型 API

> 这是一个**学习实验**，不是工程。目的不是产出可复用的代码，而是亲手把「给 API 发请求、收响应」这件事走一遍，弄清每个参数在做什么。
> 代码由作者自己写（`AGENTS.md` §2.1）；AI 只搭脚手架、排环境、卡住时给提示。

## 想回答的问题

用 Python 直接调一个大模型的 HTTP API，最少需要知道什么？

拆成可勾选的小目标（对应 GitHub Issue）：

- [ ] 发出第一个请求，把响应原样打印出来，亲眼看 JSON 长什么样
- [ ] 弄清 `model` / `messages` / `max_tokens` 这几个必填或最常见的参数各管什么
- [ ] 弄清 `temperature` / `top_p` 怎么影响输出（同一问题问几次对比）
- [ ] 看懂响应里的 `finish_reason`、`usage` 各是什么意思
- [ ] 用 `stream: true` 收一次流式响应，看看它和非流式的区别
- [ ] 知道请求出错时（key 错、超限、参数非法）API 返回什么

## 怎么跑

Python 3.13，**零第三方依赖**——只用标准库的 `urllib.request`，不装 `requests`。
原因：这个实验的目的就是看清 HTTP 请求本身长什么样，`requests` 会把最值得看的那一层包起来。

```bash
cd experiments/python-api-basics
cp ../../.env .env                 # 复制仓库根目录的 .env（含 DEEPSEEK_API_KEY）
python probe.py                    # 第一个文件，作者自己写
```

`.env` 的读取方式也是学习内容之一（标准库没有现成的 `.env` 解析器）。

## 约定

- 只用标准库。
- 文件名 snake_case，入口脚本用「动词-名词」（`probe.py`、`compare-temperature.py`）。
- 跑出来的原始响应想留档就放 `raw/`，文件名 `deepseek-<任务名>.json`；不想留就不建这个目录。
- 不写测试——这是实验，不是工程。能跑、能看清结果就够了。

## 什么时候删

当上面的小目标全部勾完、`probe.py` 长成一个能稳定对话的小脚本时，这个实验就完成了。
到那时再决定：把它蒸馏进 Herald 主体的 `LlmAdapter`（TypeScript），还是留作对照。
按 `experiments/README.md` 的约定，这个目录**可整体删除**，删除不影响仓库其它部分。
