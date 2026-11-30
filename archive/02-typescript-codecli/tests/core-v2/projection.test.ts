import assert from "node:assert/strict";
import test from "node:test";

import {
  makeEventId,
  project,
  type KernelEvent,
  type ToolDeclaration,
} from "../../src/core-v2/index.js";

function userEvent(content: string): KernelEvent {
  return {
    type: "user_message",
    id: makeEventId(),
    timestamp: Date.now(),
    content,
    source: "user",
  };
}

function assistantEvent(overrides: {
  text?: string;
  toolCalls?: { callId: string; name: string; argumentsText: string }[];
  stopReason?: "stop" | "length" | "aborted" | "error";
}): KernelEvent {
  return {
    type: "assistant_message",
    id: makeEventId(),
    timestamp: Date.now(),
    text: overrides.text ?? "",
    thinking: "",
    toolCalls: overrides.toolCalls ?? [],
    stopReason: overrides.stopReason ?? "stop",
  };
}

function toolResultEvent(callId: string, outcome: "ok" | "denied"): KernelEvent {
  return {
    type: "tool_result",
    id: makeEventId(),
    timestamp: Date.now(),
    callId,
    toolName: "read_file",
    outcome,
    content: "结果文本",
  };
}

const readTool: ToolDeclaration = {
  name: "read_file",
  description: "读文件",
  parameters: {},
};
const grepTool: ToolDeclaration = {
  name: "grep",
  description: "搜索",
  parameters: {},
};

test("基础映射：user/assistant/tool_result 进投影，元数据被跳过", () => {
  const storeEvents: KernelEvent[] = [
    { type: "session_started", id: makeEventId(), timestamp: 1, cwd: "/tmp" },
    userEvent("你好"),
    assistantEvent({ text: "我看一下" }),
    assistantEvent({
      toolCalls: [{ callId: "call_1", name: "read_file", argumentsText: "{}" }],
    }),
    toolResultEvent("call_1", "ok"),
    {
      type: "model_changed",
      id: makeEventId(),
      timestamp: 2,
      model: "deepseek-chat",
    },
    assistantEvent({ text: "完成了", stopReason: "stop" }),
  ];

  const request = project(storeEvents, {
    system: "你是助手",
    tools: [readTool],
  });

  assert.equal(request.system, "你是助手");
  assert.deepEqual(
    request.messages.map((message) => message.role),
    ["user", "assistant", "assistant", "tool_result", "assistant"],
  );
  const toolMessage = request.messages[3];
  assert.ok(toolMessage && toolMessage.role === "tool_result");
  assert.equal(toolMessage.isError, false);
  assert.deepEqual(request.tools, [readTool]);
});

test("报错且为空的 assistant 不进投影；中止的部分文本保留", () => {
  const events: KernelEvent[] = [
    userEvent("hi"),
    assistantEvent({ stopReason: "error" }),
    assistantEvent({ text: "我说了一半", stopReason: "aborted" }),
  ];
  const request = project(events, { system: "s" });
  assert.deepEqual(
    request.messages.map((message) => message.role),
    ["user", "assistant"],
  );
});

test("压缩：摘要替代此前内容，保留区间从 firstKeptEventId 起", () => {
  const user1 = userEvent("第一问");
  const assistant1 = assistantEvent({ text: "第一答" });
  const user2 = userEvent("第二问");
  const assistant2 = assistantEvent({ text: "第二答" });
  const compacted: KernelEvent = {
    type: "compacted",
    id: makeEventId(),
    timestamp: Date.now(),
    summary: "之前聊了两个问题",
    firstKeptEventId: user2.id,
  };

  const request = project(
    [user1, assistant1, user2, assistant2, compacted],
    { system: "s" },
  );
  assert.deepEqual(
    request.messages.map((message) => message.role),
    ["system", "user", "assistant"],
  );
  const summary = request.messages[0];
  assert.ok(summary && summary.role === "system");
  assert.equal(summary.content, "之前聊了两个问题");
  const keptUser = request.messages[1];
  assert.ok(keptUser && keptUser.role === "user");
  assert.equal(keptUser.content, "第二问");
});

test("压缩后追加的事件继续进入投影", () => {
  const user1 = userEvent("第一问");
  const assistant1 = assistantEvent({ text: "第一答" });
  const compacted: KernelEvent = {
    type: "compacted",
    id: makeEventId(),
    timestamp: Date.now(),
    summary: "摘要",
    firstKeptEventId: assistant1.id,
  };
  const user2 = userEvent("后续问题");

  const request = project([user1, assistant1, compacted, user2], {
    system: "s",
  });
  assert.deepEqual(
    request.messages.map((message) => message.role),
    ["system", "assistant", "user"],
  );
});

test("同一份日志喂两个模型：投影只在 tools 上不同", () => {
  const events: KernelEvent[] = [
    userEvent("问"),
    assistantEvent({ text: "答" }),
  ];
  const withRead = project(events, { system: "同", tools: [readTool] });
  const withGrep = project(events, { system: "同", tools: [grepTool] });

  assert.deepEqual(withRead.messages, withGrep.messages);
  assert.deepEqual(withRead.tools, [readTool]);
  assert.deepEqual(withGrep.tools, [grepTool]);
});
