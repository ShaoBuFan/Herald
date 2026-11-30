import assert from "node:assert/strict";
import test from "node:test";

import {
  OpenAIStreamAdapter,
  buildChatPayload,
  type SseLineTransport,
  type StreamEvent,
} from "../../src/core-v2/index.js";
import { collectStreamEvents } from "./helpers.js";

function makeTransport(lines: readonly string[]) {
  const captured: Record<string, unknown>[] = [];
  const transport: SseLineTransport = async function* (_url, _headers, payload) {
    captured.push(payload);
    for (const line of lines) {
      yield line;
    }
  };
  return { transport, captured };
}

async function collect(
  adapter: OpenAIStreamAdapter,
  request: Parameters<OpenAIStreamAdapter["stream"]>[0],
): Promise<StreamEvent[]> {
  return collectStreamEvents(adapter.stream(request));
}

const CHAT_TOOLS_REQUEST = {
  system: "系统提示",
  messages: [
    { role: "user", content: "你好" } as const,
    {
      role: "assistant",
      text: "我看看",
      thinking: "推理过程",
      toolCalls: [
        { callId: "call_9", name: "read_file", argumentsText: '{"path":"a"}' },
      ],
    } as const,
    {
      role: "tool_result",
      callId: "call_9",
      toolName: "read_file",
      content: "文件内容",
      isError: false,
    } as const,
    {
      role: "tool_result",
      callId: "call_10",
      toolName: "bash",
      content: "被拒绝",
      isError: true,
    } as const,
  ],
  tools: [
    { name: "read_file", description: "读文件", parameters: {} },
  ],
};

test("SSE 分片 → 语义事件：index 重组、usage、finish_reason", async () => {
  const lines = [
    'data: {"choices":[{"delta":{"role":"assistant","content":"你"}}]}',
    'data: {"choices":[{"delta":{"content":"好"}}]}',
    'data: {"choices":[{"delta":{"reasoning_content":"想一想"}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"read_file","arguments":"{\\"pa"}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"th\\":\\"a\\"}"}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":1,"id":"call_2","function":{"name":"list_files","arguments":"{}"}}]}}]}',
    'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}',
    'data: {"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15},"choices":[]}',
    "data: [DONE]",
  ];
  const { transport } = makeTransport(lines);
  const adapter = new OpenAIStreamAdapter({
    baseUrl: "https://api.example.com/v1",
    apiKey: "key",
    model: "test-model",
    transport,
  });

  const events = await collect(adapter, CHAT_TOOLS_REQUEST);

  assert.deepEqual(
    events.map((event) => event.type),
    [
      "text_delta",
      "text_delta",
      "thinking_delta",
      "tool_call_declared",
      "tool_call_arguments_delta",
      "tool_call_arguments_delta",
      "tool_call_declared",
      "tool_call_arguments_delta",
      "tool_call_completed",
      "tool_call_completed",
      "completed",
    ],
  );

  const declared = events[3];
  assert.ok(declared && declared.type === "tool_call_declared");
  assert.equal(declared.callId, "call_1");
  assert.equal(declared.name, "read_file");

  const first = events[8];
  assert.ok(first && first.type === "tool_call_completed");
  assert.equal(first.call.argumentsText, '{"path":"a"}');

  const done = events[events.length - 1];
  assert.ok(done && done.type === "completed");
  assert.equal(done.stopReason, "stop");
  assert.deepEqual(done.usage, {
    inputTokens: 10,
    outputTokens: 5,
    totalTokens: 15,
  });
});

test("wire 渲染：thinking 不回传、tool_result 前缀标错、tools 带 tool_choice", async () => {
  const { transport, captured } = makeTransport(["data: [DONE]"]);
  const adapter = new OpenAIStreamAdapter({
    baseUrl: "https://api.example.com/v1",
    apiKey: "key",
    model: "test-model",
    transport,
  });

  await collect(adapter, CHAT_TOOLS_REQUEST);
  const payload = captured[0];
  assert.ok(payload);

  const messages = payload["messages"] as Record<string, unknown>[];
  assert.deepEqual(
    messages.map((message) => message["role"]),
    ["system", "user", "assistant", "tool", "tool"],
  );

  const assistant = messages[2];
  assert.ok(assistant);
  assert.equal(assistant["content"], "我看看");
  assert.equal(assistant["reasoning_content"], undefined);
  const toolCalls = assistant["tool_calls"] as Record<string, unknown>[];
  assert.equal(toolCalls.length, 1);
  const functionCall = toolCalls[0]?.["function"] as Record<string, unknown>;
  assert.equal(functionCall["name"], "read_file");
  assert.equal(functionCall["arguments"], '{"path":"a"}');

  const okTool = messages[3];
  assert.ok(okTool);
  assert.equal(okTool["content"], "文件内容");
  const errorTool = messages[4];
  assert.ok(errorTool);
  assert.equal(errorTool["content"], "[error] 被拒绝");

  const tools = payload["tools"] as Record<string, unknown>[];
  assert.equal(tools.length, 1);
  assert.equal(payload["tool_choice"], "auto");
  assert.equal(payload["stream"], true);
});

test("非法 JSON chunk 与 error chunk 都转为 failed（不抛错）", async () => {
  const broken = makeTransport(["data: {oops"]);
  const adapter = new OpenAIStreamAdapter({
    baseUrl: "https://api.example.com/v1",
    apiKey: "key",
    model: "m",
    transport: broken.transport,
  });
  const events = await collect(adapter, { system: "s", messages: [], tools: [] });
  assert.deepEqual(
    events.map((event) => event.type),
    ["failed"],
  );

  const serverError = makeTransport([
    'data: {"error":{"message":"rate limited"}}',
  ]);
  const adapter2 = new OpenAIStreamAdapter({
    baseUrl: "https://api.example.com/v1",
    apiKey: "key",
    model: "m",
    transport: serverError.transport,
  });
  const events2 = await collect(adapter2, { system: "s", messages: [], tools: [] });
  assert.deepEqual(events2.map((event) => event.type), ["failed"]);
  const failure = events2[0];
  assert.ok(failure && failure.type === "failed");
  assert.match(failure.message, /rate limited/);
});

test("[DONE] 到达但未见 finish_reason：防御性 completed(stop)", async () => {
  const { transport } = makeTransport([
    'data: {"choices":[{"delta":{"content":"hi"}}]}',
    "data: [DONE]",
  ]);
  const adapter = new OpenAIStreamAdapter({
    baseUrl: "https://api.example.com/v1",
    apiKey: "key",
    model: "m",
    transport,
  });
  const events = await collect(adapter, { system: "s", messages: [], tools: [] });
  const last = events[events.length - 1];
  assert.ok(last && last.type === "completed");
  assert.equal(last.stopReason, "stop");
});

test("finish_reason=length 映射为 stopReason length", async () => {
  const { transport } = makeTransport([
    'data: {"choices":[{"delta":{"content":"截断"},"finish_reason":"length"}]}',
    "data: [DONE]",
  ]);
  const adapter = new OpenAIStreamAdapter({
    baseUrl: "https://api.example.com/v1",
    apiKey: "key",
    model: "m",
    transport,
  });
  const events = await collect(adapter, { system: "s", messages: [], tools: [] });
  const last = events[events.length - 1];
  assert.ok(last && last.type === "completed");
  assert.equal(last.stopReason, "length");
});

test("buildChatPayload：无工具时不发 tools 字段", () => {
  const payload = buildChatPayload("m", {
    system: "s",
    messages: [{ role: "user", content: "hi" }],
    tools: [],
  });
  assert.equal(payload["tools"], undefined);
  assert.equal(payload["tool_choice"], undefined);
  assert.equal(payload["stream"], true);
});

test("流尾补发：slot 沿用 wireIndex，未凑齐 id+name 的 slot 丢弃", async () => {
  const lines = [
    // wire index 有空洞（2 而非 0）：尾部不得把它重编号成 0
    'data: {"choices":[{"delta":{"tool_calls":[{"index":2,"id":"call_gap","function":{"name":"read_file"}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":2,"function":{"arguments":"{}"}}]}}]}',
    // 只有 arguments 分片、从未凑齐 id+name：尾部不得发明调用
    'data: {"choices":[{"delta":{"tool_calls":[{"index":5,"function":{"arguments":"{\\"x\\":1}"}}]}}]}',
    "data: [DONE]",
  ];
  const { transport } = makeTransport(lines);
  const adapter = new OpenAIStreamAdapter({
    baseUrl: "https://api.example.com/v1",
    apiKey: "key",
    model: "m",
    transport,
  });

  const events = await collect(adapter, { system: "s", messages: [], tools: [] });

  const completed = events.filter(
    (event): event is Extract<StreamEvent, { type: "tool_call_completed" }> =>
      event.type === "tool_call_completed",
  );
  assert.equal(completed.length, 1);
  assert.equal(completed[0]?.slot, 2);
  assert.equal(completed[0]?.call.callId, "call_gap");
  assert.equal(completed[0]?.call.name, "read_file");

  const last = events[events.length - 1];
  assert.ok(last && last.type === "completed");
});
