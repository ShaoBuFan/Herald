import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  EventStore,
  KernelAgent,
  makeEventId,
  type AgentEvent,
  type KernelEvent,
  type RunResult,
  type Tool,
} from "../../src/core-v2/index.js";
import {
  makeTool,
  sleep,
  ScriptedStreamAdapter,
  type Script,
} from "./helpers.js";

function declared(slot: number, callId: string, name: string) {
  return { type: "tool_call_declared" as const, slot, callId, name };
}

function completedCall(
  slot: number,
  callId: string,
  name: string,
  argumentsText = "{}",
) {
  return {
    type: "tool_call_completed" as const,
    slot,
    call: { callId, name, argumentsText },
  };
}

interface Fixture {
  agent: KernelAgent;
  adapter: ScriptedStreamAdapter;
  events: AgentEvent[];
}

function makeAgent(
  scripts: readonly Script[],
  options: {
    tools?: readonly Tool[];
    authz?: ConstructorParameters<typeof KernelAgent>[0]["authz"];
    maxRounds?: number;
    model?: string;
    store?: EventStore;
  } = {},
): Fixture {
  const events: AgentEvent[] = [];
  const adapter = new ScriptedStreamAdapter(scripts);
  const agent = new KernelAgent({
    store: options.store ?? EventStore.start(),
    adapter,
    system: "测试系统提示",
    tools: options.tools ?? [makeTool("read_file")],
    authz: options.authz,
    maxRounds: options.maxRounds,
    model: options.model,
    onEvent: (event) => events.push(event),
  });
  // events 是活引用：onEvent 闭包持续往里推，断言时读到的是运行后的全量。
  return { agent, adapter, events };
}

test("完整一轮：流式 delta → 工具调用 → 结果回灌 → 终稿", async () => {
  const { agent, adapter } = makeAgent([
    [
      { type: "text_delta", delta: "我来看" },
      declared(0, "call_1", "read_file"),
      { type: "tool_call_arguments_delta", slot: 0, delta: '{"path"' },
      { type: "tool_call_arguments_delta", slot: 0, delta: ':"a.txt"}' },
      completedCall(0, "call_1", "read_file", '{"path":"a.txt"}'),
      { type: "completed", stopReason: "stop", usage: { inputTokens: 10 } },
    ],
    [
      { type: "text_delta", delta: "文件内容是……" },
      { type: "completed", stopReason: "stop" },
    ],
  ]);

  const result: RunResult = await agent.run("读一下 a.txt");

  assert.equal(result.stopKind, "completed");
  assert.equal(result.text, "文件内容是……");
  assert.equal(result.rounds, 2);

  // 日志序列：user → 工具声明记账 → assistant(带调用) → tool_result(ok) → assistant(终稿)
  const types = agent.store.events.map((event) => event.type);
  assert.deepEqual(types, [
    "session_started",
    "user_message",
    "tool_loadout_changed",
    "assistant_message",
    "tool_result",
    "assistant_message",
  ]);

  const toolResult = agent.store.events[4];
  assert.ok(toolResult && toolResult.type === "tool_result");
  assert.equal(toolResult.outcome, "ok");
  assert.equal(toolResult.content, 'read_file ok: {"path":"a.txt"}');
  assert.deepEqual(toolResult.details, { args: { path: "a.txt" } });

  // 第二轮请求里有调用与结果，且结果与调用按源顺序成对。
  const secondRequest = adapter.requests[1];
  assert.ok(secondRequest);
  const roles = secondRequest.messages.map((message) => message.role);
  assert.deepEqual(roles, ["user", "assistant", "tool_result"]);
});

test("tool_loadout_changed 记账：首次记录、不变不记、增删有痕", async () => {
  const { agent } = makeAgent([
    [{ type: "completed", stopReason: "stop" }],
    [{ type: "completed", stopReason: "stop" }],
    [{ type: "completed", stopReason: "stop" }],
  ]);

  await agent.run("一");
  await agent.run("二");
  const loadoutEvents = agent.store.events.filter(
    (event): event is Extract<KernelEvent, { type: "tool_loadout_changed" }> =>
      event.type === "tool_loadout_changed",
  );
  assert.equal(loadoutEvents.length, 1);
  assert.deepEqual(loadoutEvents[0]?.added, ["read_file"]);

  agent.registry.register(makeTool("grep"));
  await agent.run("三");
  const all = agent.store.events.filter(
    (event) => event.type === "tool_loadout_changed",
  );
  assert.equal(all.length, 2);
  const second = all[1];
  assert.ok(second && second.type === "tool_loadout_changed");
  assert.deepEqual(second.added, ["grep"]);
  assert.deepEqual(second.removed, []);
});

test("unknown_tool / invalid_args 都是结构化结果，循环继续", async () => {
  const { agent, adapter } = makeAgent([
    [
      completedCall(0, "call_x", "nope"),
      completedCall(1, "call_y", "read_file", "不是json"),
      { type: "completed", stopReason: "stop" },
    ],
    [{ type: "text_delta", delta: "知道了" }, { type: "completed", stopReason: "stop" }],
  ], { tools: [makeTool("read_file")] });

  const result = await agent.run("试试");

  assert.equal(result.stopKind, "completed");
  const toolResults = agent.store.events.filter(
    (event) => event.type === "tool_result",
  );
  assert.deepEqual(
    toolResults.map((event) =>
      event.type === "tool_result" ? event.outcome : null,
    ),
    ["unknown_tool", "invalid_args"],
  );
  // 两个结果都进了下一轮请求。
  const secondRequest = adapter.requests[1];
  assert.ok(secondRequest);
  assert.equal(
    secondRequest.messages.filter((message) => message.role === "tool_result")
      .length,
    2,
  );
});

test("权限缝拒绝：denied 是结构化结论，authz 收到解析后的参数", async () => {
  const seen: { toolName: string; args: Record<string, unknown> }[] = [];
  const { agent } = makeAgent(
    [
      [
        completedCall(0, "call_bash", "bash", '{"command":"rm -rf /"}'),
        { type: "completed", stopReason: "stop" },
      ],
      [{ type: "text_delta", delta: "好的" }, { type: "completed", stopReason: "stop" }],
    ],
    {
      tools: [makeTool("bash")],
      authz: (request) => {
        seen.push({ toolName: request.toolName, args: request.arguments });
        return { decision: "deny", reason: "用户拒绝了这条命令" };
      },
    },
  );

  const result = await agent.run("删库");

  assert.equal(result.stopKind, "completed");
  assert.deepEqual(seen, [
    { toolName: "bash", args: { command: "rm -rf /" } },
  ]);
  const denied = agent.store.events.find(
    (event) => event.type === "tool_result",
  );
  assert.ok(denied && denied.type === "tool_result");
  assert.equal(denied.outcome, "denied");
  assert.match(denied.content, /用户拒绝了这条命令/);
});

test("stopReason=length：整批拒绝执行，模型重新发起", async () => {
  const { agent, adapter } = makeAgent([
    [
      completedCall(0, "call_1", "read_file", '{"path":"a"}'),
      { type: "completed", stopReason: "length" },
    ],
    [
      completedCall(0, "call_2", "read_file", '{"path":"a"}'),
      { type: "completed", stopReason: "stop" },
    ],
    [{ type: "text_delta", delta: "完成" }, { type: "completed", stopReason: "stop" }],
  ]);

  const result = await agent.run("读");

  assert.equal(result.stopKind, "completed");
  const truncated = agent.store.events.find(
    (event) =>
      event.type === "tool_result" &&
      event.outcome === "truncated",
  );
  assert.ok(truncated);
  // 第二轮请求包含截断提示，模型据此重发。
  const secondRequest = adapter.requests[1];
  assert.ok(secondRequest);
  const truncatedMessage = secondRequest.messages.find(
    (message) => message.role === "tool_result",
  );
  assert.ok(truncatedMessage && truncatedMessage.role === "tool_result");
  assert.match(truncatedMessage.content, /截断/);
});

test("terminate 提示：整批都 terminate 才提前结束", async () => {
  const { agent, adapter } = makeAgent(
    [
      [
        completedCall(0, "call_stop", "stop_tool"),
        { type: "completed", stopReason: "stop" },
      ],
    ],
    {
      tools: [
        makeTool("stop_tool", {
          run: () => ({ content: "停止", terminate: true }),
        }),
      ],
    },
  );

  const result = await agent.run("停");

  assert.equal(result.stopKind, "terminated");
  assert.equal(adapter.requests.length, 1);
});

test("并发批次：UI 事件按完成顺序，日志按源顺序", async () => {
  const { agent, events } = makeAgent(
    [
      [
        declared(0, "call_a", "slow"),
        declared(1, "call_b", "fast"),
        completedCall(0, "call_a", "slow"),
        completedCall(1, "call_b", "fast"),
        { type: "completed", stopReason: "stop" },
      ],
      [{ type: "text_delta", delta: "ok" }, { type: "completed", stopReason: "stop" }],
    ],
    {
      tools: [
        makeTool("slow", { run: async () => { await sleep(40); return { content: "A" }; } }),
        makeTool("fast", { run: async () => { await sleep(5); return { content: "B" }; } }),
      ],
    },
  );

  await agent.run("并发");

  const recorded = events.filter(
    (event) => event.type === "tool_result_recorded",
  );
  assert.deepEqual(
    recorded.map((event) =>
      event.type === "tool_result_recorded" ? event.callId : null,
    ),
    ["call_b", "call_a"],
  );

  const persisted = agent.store.events.filter(
    (event) => event.type === "tool_result",
  );
  assert.deepEqual(
    persisted.map((event) =>
      event.type === "tool_result" ? event.callId : null,
    ),
    ["call_a", "call_b"],
  );
});

test("sequential 标记：任一工具 sequential 则整批串行", async () => {
  const executionOrder: string[] = [];
  const { agent, events } = makeAgent(
    [
      [
        declared(0, "call_x", "x_tool"),
        declared(1, "call_y", "y_tool"),
        completedCall(0, "call_x", "x_tool"),
        completedCall(1, "call_y", "y_tool"),
        { type: "completed", stopReason: "stop" },
      ],
      [{ type: "text_delta", delta: "ok" }, { type: "completed", stopReason: "stop" }],
    ],
    {
      tools: [
        makeTool("x_tool", {
          executionMode: "sequential",
          run: async () => {
            executionOrder.push("x:start");
            await sleep(30);
            executionOrder.push("x:end");
            return { content: "X" };
          },
        }),
        makeTool("y_tool", {
          run: async () => {
            executionOrder.push("y:start");
            await sleep(2);
            executionOrder.push("y:end");
            return { content: "Y" };
          },
        }),
      ],
    },
  );

  await agent.run("串行");

  assert.deepEqual(executionOrder, ["x:start", "x:end", "y:start", "y:end"]);
  const recorded = events.filter(
    (event) => event.type === "tool_result_recorded",
  );
  assert.deepEqual(
    recorded.map((event) =>
      event.type === "tool_result_recorded" ? event.callId : null,
    ),
    ["call_x", "call_y"],
  );
});

test("中止：部分文本入日志，调用不执行，无第二轮请求", async () => {
  let resolveFirstDelta: () => void = () => {};
  const firstDelta = new Promise<void>((resolve) => {
    resolveFirstDelta = resolve;
  });

  const stallScript: Script = (signal) =>
    (async function* () {
      yield { type: "text_delta", delta: "我说了一半" };
      await new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve();
          return;
        }
        signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    })();

  const events: AgentEvent[] = [];
  const agent = new KernelAgent({
    store: EventStore.start(),
    adapter: new ScriptedStreamAdapter([stallScript]),
    system: "测试系统提示",
    tools: [makeTool("read_file")],
    onEvent: (event) => {
      events.push(event);
      if (event.type === "assistant_delta" && event.kind === "text") {
        resolveFirstDelta();
      }
    },
  });

  const runPromise = agent.run("长任务");
  await firstDelta;
  agent.abort();
  const result = await runPromise;

  assert.equal(result.stopKind, "aborted");
  const last = agent.store.events[agent.store.events.length - 1];
  assert.ok(last && last.type === "assistant_message");
  assert.equal(last.stopReason, "aborted");
  assert.equal(last.text, "我说了一半");
  assert.equal(
    agent.store.events.some((event) => event.type === "tool_result"),
    false,
  );
});

test("steering：运行中入队，下一轮请求前进入日志", async () => {
  let startedResolve: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    startedResolve = resolve;
  });

  const { agent, adapter } = makeAgent(
    [
      [
        declared(0, "call_slow", "slow_tool"),
        completedCall(0, "call_slow", "slow_tool"),
        { type: "completed", stopReason: "stop" },
      ],
      [{ type: "text_delta", delta: "done" }, { type: "completed", stopReason: "stop" }],
    ],
    {
      tools: [
        makeTool("slow_tool", {
          run: async () => {
            startedResolve();
            await sleep(30);
            return { content: "slow" };
          },
        }),
      ],
    },
  );

  const runPromise = agent.run("慢慢来");
  await started;
  agent.steer("中途插入的话");
  await runPromise;

  const steerEvent = agent.store.events.find(
    (event) =>
      event.type === "user_message" && event.source === "steer",
  );
  assert.ok(steerEvent && steerEvent.type === "user_message");

  const secondRequest = adapter.requests[1];
  assert.ok(secondRequest);
  const steerMessage = secondRequest.messages.find(
    (message) => message.role === "user" && message.content === "中途插入的话",
  );
  assert.ok(steerMessage);
});

test("maxRounds：轮次耗尽返回 max_rounds", async () => {
  const { agent, adapter } = makeAgent(
    [
      [
        completedCall(0, "call_1", "read_file"),
        { type: "completed", stopReason: "stop" },
      ],
    ],
    { maxRounds: 1 },
  );

  const result = await agent.run("死循环");

  assert.equal(result.stopKind, "max_rounds");
  assert.equal(adapter.requests.length, 1);
});

test("崩溃恢复：补写未完成配对，第一轮请求严格成对", async () => {
  // 模拟进程被杀：assistant 发了调用，结果还没写。
  const store = new EventStore([
    {
      type: "assistant_message",
      id: makeEventId(),
      timestamp: Date.now(),
      text: "",
      thinking: "",
      toolCalls: [{ callId: "call_lost", name: "read_file", argumentsText: "{}" }],
      stopReason: "aborted",
    },
  ]);
  const { agent, adapter } = makeAgent(
    [[{ type: "text_delta", delta: "继续" }, { type: "completed", stopReason: "stop" }]],
    { store },
  );

  await agent.run("接着来");

  const repaired = store.events.find(
    (event) => event.type === "tool_result",
  );
  assert.ok(repaired && repaired.type === "tool_result");
  assert.equal(repaired.callId, "call_lost");
  assert.equal(repaired.outcome, "aborted");
  assert.match(repaired.content, /没有执行/);

  const firstRequest = adapter.requests[0];
  assert.ok(firstRequest);
  assert.deepEqual(
    firstRequest.messages.map((message) => message.role),
    ["assistant", "tool_result", "user"],
  );
});

test("压缩是日志事件：切点与摘要可回放", async () => {
  const { agent, adapter } = makeAgent([
    [{ type: "text_delta", delta: "答一" }, { type: "completed", stopReason: "stop" }],
    [{ type: "text_delta", delta: "答二" }, { type: "completed", stopReason: "stop" }],
    [{ type: "text_delta", delta: "答三" }, { type: "completed", stopReason: "stop" }],
  ]);

  await agent.run("第一问");
  await agent.run("第二问");
  // 手动压缩：保留最后一个 user span，之前的全部由摘要替代。
  await agent.compact({
    summary: "前两问的摘要",
    keepLastUserMessages: 1,
  });
  await agent.run("第三问");

  const compacted = agent.store.events.find(
    (event) => event.type === "compacted",
  );
  assert.ok(compacted && compacted.type === "compacted");
  const userEvents = agent.store.events.filter(
    (event) => event.type === "user_message" && event.source === "user",
  );
  const secondUser = userEvents[1];
  assert.ok(secondUser && secondUser.type === "user_message");
  assert.equal(compacted.firstKeptEventId, secondUser.id);

  // 压缩后的下一轮请求：摘要在最前；第一问被摘要替代，第二问保留。
  const thirdRequest = adapter.requests[2];
  assert.ok(thirdRequest);
  const firstMessage = thirdRequest.messages[0];
  assert.ok(firstMessage && firstMessage.role === "system");
  assert.equal(firstMessage.content, "前两问的摘要");
  assert.equal(
    thirdRequest.messages.filter(
      (message) => message.role === "user" && message.content === "第一问",
    ).length,
    0,
  );
  assert.equal(
    thirdRequest.messages.filter(
      (message) => message.role === "user" && message.content === "第二问",
    ).length,
    1,
  );
});

test("model_changed 记账", async () => {
  const { agent } = makeAgent([
    [{ type: "completed", stopReason: "stop" }],
    [{ type: "completed", stopReason: "stop" }],
  ], { model: "deepseek-chat" });

  await agent.run("一");
  await agent.run("二");

  const changes = agent.store.events.filter(
    (event) => event.type === "model_changed",
  );
  assert.equal(changes.length, 1);
  const change = changes[0];
  assert.ok(change && change.type === "model_changed");
  assert.equal(change.model, "deepseek-chat");
});

test("forkFrom 之后内核可以从截断点继续跑", async () => {
  const { agent } = makeAgent([
    [{ type: "text_delta", delta: "第一答" }, { type: "completed", stopReason: "stop" }],
    [
      declared(0, "call_fork", "read_file"),
      completedCall(0, "call_fork", "read_file"),
      { type: "completed", stopReason: "stop" },
    ],
    [{ type: "text_delta", delta: "fork 后的答" }, { type: "completed", stopReason: "stop" }],
  ]);

  await agent.run("第一问");
  const firstAnswer = agent.store.events.find(
    (event) => event.type === "assistant_message",
  );
  assert.ok(firstAnswer && firstAnswer.type === "assistant_message");

  await agent.run("第二问（发出调用后 fork）");
  // 前缀：session_started + user + tool_loadout_changed + assistant(第一答)
  const forked = agent.store.forkFrom(firstAnswer.id);
  assert.equal(forked.events.length, 4);

  // 用 fork 出来的存储接着跑：第一轮请求只包含 fork 前缀 + 新输入。
  const forkAdapter = new ScriptedStreamAdapter([
    [{ type: "text_delta", delta: "fork 后的答" }, { type: "completed", stopReason: "stop" }],
  ]);
  const forkAgent = new KernelAgent({
    store: forked,
    adapter: forkAdapter,
    system: "测试系统提示",
    tools: [makeTool("read_file")],
  });
  await forkAgent.run("重新问第二问");

  const request = forkAdapter.requests[0];
  assert.ok(request);
  assert.deepEqual(
    request.messages.map((message) => message.role),
    ["user", "assistant", "user"],
  );
});

test("落盘失败：run() 以写错误拒绝，内存日志完好", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "core-v2-agent-"));
  // 指向不存在目录：每次 appendFile 都失败，writeError 被 settle 统一上抛。
  const store = EventStore.start({
    file: path.join(dir, "missing", "session.jsonl"),
  });
  const { agent, adapter } = makeAgent(
    [[{ type: "text_delta", delta: "答" }, { type: "completed", stopReason: "stop" }]],
    { store },
  );

  await assert.rejects(() => agent.run("你好"), /ENOENT/);
  assert.equal(agent.isRunning(), false);
  // 循环本身跑完了，内存态完好——分叉不允许被静默掩盖，错误走 run() 拒绝。
  assert.deepEqual(
    agent.store.events.map((event) => event.type),
    ["session_started", "user_message", "tool_loadout_changed", "assistant_message"],
  );
  assert.equal(adapter.requests.length, 1);
});

test("authz 崩溃按 fail-closed 处理：denied 回灌，循环不中断", async () => {
  const { agent } = makeAgent(
    [
      [completedCall(0, "call_1", "read_file"), { type: "completed", stopReason: "stop" }],
      [{ type: "text_delta", delta: "不执行了" }, { type: "completed", stopReason: "stop" }],
    ],
    {
      authz: () => {
        throw new Error("审批 UI 崩了");
      },
    },
  );

  const result = await agent.run("读文件");

  assert.equal(result.stopKind, "completed");
  const toolResult = agent.store.events.find(
    (event): event is Extract<KernelEvent, { type: "tool_result" }> =>
      event.type === "tool_result",
  );
  assert.ok(toolResult);
  assert.equal(toolResult.outcome, "denied");
  assert.match(toolResult.content, /权限检查失败/);
  assert.match(toolResult.content, /审批 UI 崩了/);
});

test("终态事件统一：aborted 与 max_rounds 也发 run_finished", async () => {
  let resolveDelta: () => void = () => {};
  const firstDelta = new Promise<void>((resolve) => {
    resolveDelta = resolve;
  });
  const stallScript: Script = (signal) =>
    (async function* () {
      yield { type: "text_delta", delta: "一半" };
      await new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve();
          return;
        }
        signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    })();

  const events: AgentEvent[] = [];
  const agent = new KernelAgent({
    store: EventStore.start(),
    adapter: new ScriptedStreamAdapter([stallScript]),
    system: "测试系统提示",
    tools: [makeTool("read_file")],
    onEvent: (event) => {
      events.push(event);
      if (event.type === "assistant_delta") {
        resolveDelta();
      }
    },
  });

  const runPromise = agent.run("长任务");
  await firstDelta;
  agent.abort();
  await runPromise;
  const last = events[events.length - 1];
  assert.ok(last && last.type === "run_finished");

  const exhausted = makeAgent(
    [[completedCall(0, "call_1", "read_file"), { type: "completed", stopReason: "stop" }]],
    { maxRounds: 1 },
  );
  await exhausted.agent.run("死循环");
  const lastOfMax = exhausted.events[exhausted.events.length - 1];
  assert.ok(lastOfMax && lastOfMax.type === "run_finished");
});

test("重复 callId：只认第一次声明，配对不错位", async () => {
  const { agent } = makeAgent([
    [
      completedCall(0, "call_dup", "read_file", '{"path":"a"}'),
      completedCall(1, "call_dup", "read_file", '{"path":"b"}'),
      { type: "completed", stopReason: "stop" },
    ],
    [{ type: "text_delta", delta: "ok" }, { type: "completed", stopReason: "stop" }],
  ]);

  const result = await agent.run("重复调用");

  assert.equal(result.stopKind, "completed");
  const drafts = agent.store.events.filter(
    (event): event is Extract<KernelEvent, { type: "assistant_message" }> =>
      event.type === "assistant_message" && event.toolCalls.length > 0,
  );
  assert.equal(drafts.length, 1);
  assert.deepEqual(
    drafts[0]?.toolCalls.map((call) => call.callId),
    ["call_dup"],
  );
  const results = agent.store.events.filter(
    (event): event is Extract<KernelEvent, { type: "tool_result" }> =>
      event.type === "tool_result",
  );
  assert.equal(results.length, 1);
  assert.equal(results[0]?.callId, "call_dup");
  assert.match(results[0]?.content ?? "", /"path":"a"/);
});

test("compact 不能在运行中调用", async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const hangingScript: Script = () =>
    (async function* () {
      yield { type: "text_delta", delta: "进行中" };
      await gate;
    })();

  const { agent } = makeAgent([hangingScript]);

  const runPromise = agent.run("长任务");
  await assert.rejects(
    () => agent.compact({ summary: "运行中压缩" }),
    /运行中/,
  );
  release();
  await runPromise;
});

test("压缩切点不计 steer：保留区间以真实用户输入为界", async () => {
  const { agent, adapter } = makeAgent([
    [{ type: "text_delta", delta: "答一" }, { type: "completed", stopReason: "stop" }],
    [{ type: "text_delta", delta: "答二" }, { type: "completed", stopReason: "stop" }],
    [{ type: "text_delta", delta: "答三" }, { type: "completed", stopReason: "stop" }],
  ]);

  await agent.run("第一问");
  // steer 在 run2 的第一轮排空，落在「第二问」之后。
  agent.steer("遗留插话");
  await agent.run("第二问");
  await agent.compact({ summary: "第一问的摘要", keepLastUserMessages: 1 });
  await agent.run("第三问");

  const thirdRequest = adapter.requests[2];
  assert.ok(thirdRequest);
  const userContents = thirdRequest.messages
    .filter((message) => message.role === "user")
    .map((message) => (message.role === "user" ? message.content : ""));
  // 切点是「第二问」而非 steer：第一问被摘要替代，第二问与插话都保留。
  assert.deepEqual(userContents, ["第二问", "遗留插话", "第三问"]);
});

test("loadout 记账从日志恢复：重启后不重复记「全部新增」", async () => {
  const store = EventStore.start();
  store.append({
    type: "tool_loadout_changed",
    id: makeEventId(),
    timestamp: Date.now(),
    active: ["read_file"],
    added: ["read_file"],
    removed: [],
  });
  const { agent } = makeAgent(
    [[{ type: "text_delta", delta: "ok" }, { type: "completed", stopReason: "stop" }]],
    { store },
  );

  await agent.run("重启后的第一轮");

  let loadouts = agent.store.events.filter(
    (event): event is Extract<KernelEvent, { type: "tool_loadout_changed" }> =>
      event.type === "tool_loadout_changed",
  );
  // 工具集与日志一致：只有预置那条，没有新记录。
  assert.equal(loadouts.length, 1);

  agent.registry.register(makeTool("grep"));
  await agent.run("第二轮");
  loadouts = agent.store.events.filter(
    (event): event is Extract<KernelEvent, { type: "tool_loadout_changed" }> =>
      event.type === "tool_loadout_changed",
  );
  assert.equal(loadouts.length, 2);
  const second = loadouts[1];
  assert.ok(second);
  assert.deepEqual(second.added, ["grep"]);
  assert.deepEqual(second.removed, []);
});
