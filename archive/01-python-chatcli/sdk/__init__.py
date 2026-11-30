"""chatcli 的包根。

`agent_sdk` 是框架无关的 agent 运行时；`app` 是 CLI 应用与适配器。
显式声明包边界，避免依赖命名空间包的隐式路径（此前必须先 `cd chatcli`
或设置 `PYTHONPATH` 才能导入）。
"""
