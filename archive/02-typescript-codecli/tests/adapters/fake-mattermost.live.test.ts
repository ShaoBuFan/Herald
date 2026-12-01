import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import assert from "node:assert/strict";
import test from "node:test";

import { loadEnvFiles } from "../../src/app/env.js";
import {
  createFakeMattermostServer,
} from "../../src/dev/fake-mattermost-server.js";
import {
  MattermostModel,
  type MattermostConfig,
  type MattermostState,
} from "../../src/app/adapters/mattermost-model.js";
import {
  Agent,
  AgentConfig,
  InMemoryMessageStore,
  ModelRequest,
  Tool,
  ToolRegistry,
} from "../../src/core/index.js";

/**
 * 真 DeepSeek + 伪 Mattermost API 的端到端冒烟——刻意不进 run-tests.ts，
 * 保持 `pnpm test` 离线。手动跑法：
 *   CODECLI_LIVE=1 pnpm exec tsx --test tests/adapters/fake-mattermost.live.test.ts
 *
 * 验证的是「现有项目零改动」这条路：MattermostModel 原样使用，
 * 只是 base_url 指向伪 API。
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, "..", "..");
// 项目已于 2026-11-30 移入 archive/，仓库根比项目根高两层
const repositoryRoot = path.resolve(projectRoot, "..", "..");
loadEnvFiles([
  path.join(process.cwd(), ".env"),
  path.join(projectRoot, ".env"),
  path.join(repositoryRoot, ".env"),
]);

const apiKey = (process.env["DEEPSEEK_API_KEY"] ?? "").trim();
const shouldRun = Boolean(apiKey) && process.env["CODECLI_LIVE"] === "1";

const FAKE_STATE: MattermostState = {
  current_account: {
    CSRF_TOKEN: "fake-csrf",
    AUTH_TOKEN: "fake-auth",
    USER_ID: "fake-user",
    TEAM_ID: "fake-team",
  },
  current_model_key: "sendMessageToLLM",
  current_model_name: "deepseek-chat",
};

function fakeConfig(baseUrl: string): MattermostConfig {
  return { base_url: baseUrl };
}

async function listen(server: import("node:http").Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return address.port;
}

async function makeModel(
  t: import("node:test").TestContext,
): Promise<MattermostModel> {
  const server = createFakeMattermostServer({
    baseUrl:
      (process.env["DEEPSEEK_BASE_URL"] ?? "").trim() ||
      "https://api.deepseek.com/v1",
    apiKey,
    model: (process.env["DEEPSEEK_MODEL"] ?? "").trim() || "deepseek-chat",
    log: (line) => console.log(line),
  });
  const port = await listen(server);
  // 不关服务器 node --test 会等进程挂起；fetch 的 keep-alive 连接也要强断。
  t.after(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return new MattermostModel(
    FAKE_STATE,
    fakeConfig(`http://127.0.0.1:${port}`),
  );
}

test(
  "伪 API + 真 MattermostModel：一轮纯文本终答",
  { skip: shouldRun ? false : "需要 DEEPSEEK_API_KEY 且 CODECLI_LIVE=1" },
  async (t) => {
    const model = await makeModel(t);

    const turn = await model.complete(
      new ModelRequest({
        messages: [
          {
            role: "user",
            content: "用一句话回答：TypeScript 的 satisfies 关键字解决什么问题？",
          },
        ],
        system: "你是编程助手。回答保持简短。",
        tools: [],
      }),
    );

    assert.match(turn.thought, /./);
    assert.ok(turn.content.trim().length > 0);
    assert.equal(turn.toolCalls.length, 0);
  },
);

test(
  "伪 API + 真 MattermostModel：文本协议工具往返",
  { skip: shouldRun ? false : "需要 DEEPSEEK_API_KEY 且 CODECLI_LIVE=1" },
  async (t) => {
    const model = await makeModel(t);

    const packageJsonPath = path.join(projectRoot, "package.json");
    const tools = new ToolRegistry([
      new Tool(
        "read_file",
        "读取文件内容",
        {
          type: "object",
          properties: { path: { type: "string" } },
          required: ["path"],
        },
        (arguments_) => {
          const target = path.resolve(
            projectRoot,
            String(arguments_["path"] ?? ""),
          );
          const text = readFileSync(target, "utf8");
          return { path: arguments_["path"], content: text.slice(0, 2000) };
        },
      ),
    ]);

    const result = await new Agent(
      model,
      tools,
      new InMemoryMessageStore(),
      new AgentConfig({
        systemPrompt: "你是本地工作区里的编程 agent。回答使用中文。",
        maxRounds: 6,
      }),
    ).run("读一下 package.json，告诉我 name 字段的值。");

    assert.match(result.final, /codecli/);
  },
);
