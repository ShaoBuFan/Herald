import assert from "node:assert/strict";
import test from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import {
  createFakeMattermostServer,
  type ForwardFn,
} from "../../src/dev/fake-mattermost-server.js";
import {
  buildParsed,
} from "../../src/dev/fake-mattermost-shared.js";

// ---------------------------------------------------------------------------
// 离线测试：forward 注入假后台，不碰网络。
// ---------------------------------------------------------------------------

async function makeServer(
  t: import("node:test").TestContext,
  forward: ForwardFn,
  capacity = 200,
): Promise<string> {
  const server = createFakeMattermostServer({
    baseUrl: "http://unused.example.com/v1",
    apiKey: "unused",
    model: "unused",
    forward,
    capacity,
    log: () => {},
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  t.after(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `http://127.0.0.1:${address.port}`;
}

interface RoundResponse {
  status: number;
  json: Record<string, unknown>;
}

async function post(
  base: string,
  body: unknown,
): Promise<RoundResponse> {
  const response = await fetch(
    `${base}/plugins/aslead-chatgpt/sendMessageToLLM`,
    {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify(body),
    },
  );
  return {
    status: response.status,
    json: (await response.json()) as Record<string, unknown>,
  };
}

interface StoredRecord {
  id: number;
  route: string;
  messages: Array<{ role: string; content: string }>;
  respMessage: string | null;
  usage: Record<string, unknown> | null;
  parsed: {
    ok: boolean;
    kind?: string;
    thought?: string;
    final?: string;
    calls?: Array<{ tool: string; args: unknown }>;
    errorCode?: string;
  };
  error: string | null;
}

async function records(base: string): Promise<StoredRecord[]> {
  const response = await fetch(`${base}/inspector/api/records`);
  return (await response.json()) as StoredRecord[];
}

test("对话请求返回 respMessage 并被记录，协议解析随记录给出", async (t) => {
  const base = await makeServer(
    t,
    async () => ({
      content: "thought: 想好了\n\n<final>\n结论在这里",
      usage: { total_tokens: 9 },
    }),
  );

  const { status, json } = await post(base, [
    { role: "user", content: "hi" },
  ]);

  assert.equal(status, 200);
  assert.equal(json["respMessage"], "thought: 想好了\n\n<final>\n结论在这里");

  const stored = await records(base);
  assert.equal(stored.length, 1);
  const record = stored[0]!;
  assert.equal(record.error, null);
  assert.equal(record.respMessage, "thought: 想好了\n\n<final>\n结论在这里");
  assert.deepEqual(record.messages, [{ role: "user", content: "hi" }]);
  assert.equal(record.usage?.["total_tokens"], 9);
  assert.equal(record.parsed.ok, true);
  assert.equal(record.parsed.kind, "final");
  assert.equal(record.parsed.thought, "想好了");
  assert.equal(record.parsed.final, "结论在这里");
});

test("动作轮的 calls 被解析进记录", async (t) => {
  const base = await makeServer(
    t,
    async () => ({
      content:
        "thought: 先读文件。\n\n<action>\n" +
        '{"calls": [{"tool": "read_file", "args": {"path": "README.md"}}]}',
    }),
  );

  const { status } = await post(base, [{ role: "user", content: "hi" }]);
  assert.equal(status, 200);

  const stored = await records(base);
  assert.equal(stored[0]?.parsed.kind, "tool_calls");
  const call = stored[0]?.parsed.calls?.[0];
  assert.ok(call);
  assert.equal(call.tool, "read_file");
  assert.deepEqual(call.args, { path: "README.md" });
});

test("GET / 返回监视器页面，/inspector/api/records 返回 JSON", async (t) => {
  const base = await makeServer(t, async () => ({
    content: "thought: d\n\n<final>\nok",
  }));

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /伪 API 监视器/);
  assert.match(html, /\/inspector\/events/);

  const samePage = await fetch(`${base}/inspector`);
  assert.equal(samePage.status, 200);

  const empty = await fetch(`${base}/inspector/api/records`);
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), []);
});

test("协议违规照常回传 respMessage，记录里带违规码", async (t) => {
  const base = await makeServer(t, async () => ({
    content: "thought: t\n\nno marker here",
  }));

  const { status } = await post(base, [{ role: "user", content: "hi" }]);
  assert.equal(status, 200);

  const stored = await records(base);
  assert.equal(stored[0]?.parsed.ok, false);
  assert.equal(stored[0]?.parsed.errorCode, "missing_payload");
});

test("后台失败记录为请求失败，端点返回 500", async (t) => {
  const base = await makeServer(
    t,
    async () => {
      throw new Error("DeepSeek 超时");
    },
  );

  const { status, json } = await post(base, [{ role: "user", content: "hi" }]);
  assert.equal(status, 500);
  assert.match(String(json["error"]), /DeepSeek 超时/);

  const stored = await records(base);
  assert.equal(stored.length, 1);
  assert.match(stored[0]!.error ?? "", /DeepSeek 超时/);
  assert.equal(stored[0]!.respMessage, null);
});

test("监视器容量裁剪：只留最近 N 轮", async (t) => {
  const base = await makeServer(
    t,
    async () => ({ content: "thought: d\n\n<final>\nok" }),
    2,
  );

  await post(base, [{ role: "user", content: "一" }]);
  await post(base, [{ role: "user", content: "二" }]);
  await post(base, [{ role: "user", content: "三" }]);

  const stored = await records(base);
  assert.deepEqual(
    stored.map((record) => record.id),
    [2, 3],
  );
});

test("SSE：先重放已有记录，再实时广播新一轮", async (t) => {
  const base = await makeServer(
    t,
    async (messages) => ({
      content: `thought: d\n\n<final>\n${messages[0]?.content ?? ""}`,
    }),
  );

  // 先跑一轮，保证 SSE 连上时有历史可重放。
  await post(base, [{ role: "user", content: "第一轮" }]);

  const stream = await fetch(`${base}/inspector/events`);
  assert.equal(
    stream.headers.get("content-type"),
    "text/event-stream; charset=utf-8",
  );
  assert.ok(stream.body);

  const reader = stream.body.getReader();
  t.after(() => reader.cancel().catch(() => {}));

  // 读到下一个 record 事件的 data 行（跳过 retry 行与心跳）。
  async function nextDataEvent(): Promise<string> {
    let buffer = "";
    for (;;) {
      const index = buffer.indexOf("\n\n");
      if (index !== -1) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (!block.includes("event: record")) {
          continue;
        }
        const dataLine = block
          .split("\n")
          .find((line) => line.startsWith("data: "));
        if (dataLine) {
          return dataLine.slice("data: ".length);
        }
        continue;
      }
      const { done, value } = await reader.read();
      if (done) {
        throw new Error("SSE 流提前结束");
      }
      buffer += new TextDecoder().decode(value, { stream: true });
    }
  }

  function withTimeout<T>(promise: Promise<T>): Promise<T> {
    return Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        setTimeout(() => reject(new Error("SSE 事件等待超时")), 5000);
      }),
    ]);
  }

  // 重放：已有的一轮先到达。
  const replayed = JSON.parse(await withTimeout(nextDataEvent())) as {
    id: number;
  };
  assert.equal(replayed.id, 1);

  // 实时广播：第二轮在连接建立后发出。
  await post(base, [{ role: "user", content: "第二轮" }]);
  const live = JSON.parse(await withTimeout(nextDataEvent())) as {
    id: number;
  };
  assert.equal(live.id, 2);
});

test("buildParsed 直接给出违规码与自愈标记", () => {
  const ok = buildParsed("thought: d\n\n<final>\n内容");
  assert.equal(ok.ok, true);
  assert.equal(ok.kind, "final");
  assert.deepEqual(ok.recoveredReasons, []);

  const recovered = buildParsed(
    "thought: t\n\n<action>\n```json\n" +
      '{"calls": [{"tool": "x", "args": {}}]}\n```',
  );
  assert.equal(recovered.ok, true);
  assert.equal(recovered.recovered, true);

  const bad = buildParsed("thought: t\n\n<action>\n[]");
  assert.equal(bad.ok, false);
  assert.equal(bad.errorCode, "not_an_object");
});

test("自愈原因逐项点名：闭合标签 / 围栏 / arguments 别名", () => {
  const finalClosed = buildParsed("thought: d\n\n<final>\n答案\n</final>");
  assert.equal(finalClosed.recovered, true);
  assert.deepEqual(finalClosed.recoveredReasons, [
    "终答结尾写了 </final> 闭合标签（协议要求不写）",
  ]);

  // 终答正文里的 ``` 是正常 Markdown，不算自愈触发点。
  const finalWithCodeFence = buildParsed(
    "thought: d\n\n<final>\n```ts\nconst x = 1;\n```",
  );
  assert.equal(finalWithCodeFence.recovered, false);
  assert.deepEqual(finalWithCodeFence.recoveredReasons, []);

  const actionClosed = buildParsed(
    'thought: t\n\n<action>\n{"calls": [{"tool": "x", "args": {}}]}\n</action>',
  );
  assert.deepEqual(actionClosed.recoveredReasons, [
    "动作 JSON 结尾写了 </action> 闭合标签（协议要求不写）",
  ]);

  const actionFenced = buildParsed(
    "thought: t\n\n<action>\n```json\n" +
      '{"calls": [{"tool": "x", "args": {}}]}\n```',
  );
  assert.deepEqual(actionFenced.recoveredReasons, [
    "动作 JSON 加了 Markdown 代码围栏（协议要求裸 JSON）",
  ]);

  const actionAlias = buildParsed(
    'thought: t\n\n<action>\n{"calls": [{"tool": "x", "arguments": {}}]}',
  );
  assert.deepEqual(actionAlias.recoveredReasons, [
    "调用字段用了 arguments 别名（协议要求 args）",
  ]);
});
