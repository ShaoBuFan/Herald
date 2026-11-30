import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  EventStore,
  findUnansweredToolCalls,
  makeEventId,
  type KernelEvent,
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

function assistantWithCalls(callIds: string[]): KernelEvent {
  return {
    type: "assistant_message",
    id: makeEventId(),
    timestamp: Date.now(),
    text: "",
    thinking: "",
    toolCalls: callIds.map((callId) => ({
      callId,
      name: "read_file",
      argumentsText: "{}",
    })),
    stopReason: "stop",
  };
}

async function tempFile(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "core-v2-store-"));
  return path.join(dir, "session.jsonl");
}

test("start 写入 session_started，append 保持顺序", () => {
  const store = EventStore.start({ cwd: "/tmp" });
  assert.equal(store.events.length, 1);
  const head = store.events[0];
  assert.ok(head && head.type === "session_started");

  store.append(userEvent("你好"));
  assert.equal(store.events.length, 2);
  const last = store.events[1];
  assert.ok(last && last.type === "user_message");
  assert.equal(last.content, "你好");
});

test("JSONL 往返：append 落盘，loadFile 恢复一致", async () => {
  const file = await tempFile();
  const store = EventStore.start({ file, cwd: "/tmp" });
  store.append(userEvent("第一条"));
  store.append({
    type: "assistant_message",
    id: makeEventId(),
    timestamp: Date.now(),
    text: "回答",
    thinking: "想想",
    toolCalls: [],
    stopReason: "stop",
    usage: { inputTokens: 3, outputTokens: 4 },
  });
  await store.settle();

  const restored = await EventStore.loadFile(file);
  assert.deepEqual(
    restored.events.map((event) => JSON.stringify(event)),
    store.events.map((event) => JSON.stringify(event)),
  );
});

test("崩溃容忍：尾部半行被丢弃，中间损坏行抛错", async () => {
  const file = await tempFile();
  const first = userEvent("第一条");
  const second = userEvent("第二条");
  const partial = '{"type":"user_message","id":"abc","timestamp":1,"cont';

  await writeFile(
    file,
    `${JSON.stringify(first)}\n${JSON.stringify(second)}\n${partial}`,
    "utf8",
  );
  const restored = await EventStore.loadFile(file);
  assert.equal(restored.events.length, 2);

  const broken = await tempFile();
  await writeFile(
    broken,
    `${JSON.stringify(first)}\ngarbage{\n${JSON.stringify(second)}\n`,
    "utf8",
  );
  await assert.rejects(() => EventStore.loadFile(broken), /损坏行/);
});

test("逐字段校验：中间行缺字段按损坏行抛错", async () => {
  const file = await tempFile();
  const first = userEvent("第一条");
  const second = userEvent("第二条");
  // 合法 JSON、公共头齐全，但 tool_result 缺 callId/content——
  // 只验公共头的旧校验会放它入日志，崩在很后面的 projection。
  const missing = '{"type":"tool_result","id":"x","timestamp":1}';
  await writeFile(
    file,
    `${JSON.stringify(first)}\n${missing}\n${JSON.stringify(second)}\n`,
    "utf8",
  );
  await assert.rejects(() => EventStore.loadFile(file), /损坏行/);
});

test("forkFrom 取前缀；未知 id 抛错", () => {
  const store = EventStore.start();
  const user = userEvent("hello");
  store.append(user);
  const assistant = assistantWithCalls([]);
  store.append(assistant);

  const forked = store.forkFrom(user.id);
  assert.equal(forked.events.length, 2);
  const forkedHead = forked.events[1];
  assert.ok(forkedHead && forkedHead.type === "user_message");

  assert.throws(() => store.forkFrom("no-such-id"), /事件不存在/);
});

test("findUnansweredToolCalls 找出没有结果的调用", () => {
  const store = EventStore.start();
  store.append(assistantWithCalls(["call_1", "call_2"]));
  assert.deepEqual(
    findUnansweredToolCalls(store.events).map((call) => call.callId),
    ["call_1", "call_2"],
  );

  store.append({
    type: "tool_result",
    id: makeEventId(),
    timestamp: Date.now(),
    callId: "call_1",
    toolName: "read_file",
    outcome: "ok",
    content: "内容",
  });
  assert.deepEqual(
    findUnansweredToolCalls(store.events).map((call) => call.callId),
    ["call_2"],
  );
});
