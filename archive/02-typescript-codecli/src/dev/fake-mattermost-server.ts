import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadEnvFiles } from "../app/env.js";
import {
  DEFAULT_TIMEOUT,
  chatCompletionsUrl,
  httpPostJson,
  requestHeaders,
} from "../app/adapters/openai-common.js";
import {
  buildParsed,
  type WireMessage,
} from "./fake-mattermost-shared.js";
import { InspectorHub } from "./fake-mattermost-inspector.js";

/**
 * 伪 Mattermost 插件 API——在 **HTTP 边界**上仿造，后台接 DeepSeek。
 *
 * 动机：Mattermost 服务不可达时，现有的 `pnpm dev` 入口（MattermostModel +
 * 文本协议 + UI）就没有可连的后端。本文件伪装成 Mattermost 插件服务器：
 * 接口契约与真实插件一致（收消息数组，返回 `{ respMessage: 纯文本 }`），
 * 只是 respMessage 由 DeepSeek 生成。**现有项目一行不改**——把 config.json
 * 的 BASE_URL 指到本服务器即可。
 *
 * 契约对照（见 mattermost-model.ts）：
 * - `POST /plugins/aslead-chatgpt/<key>?requestTime=...&accessTeam=...`
 *   请求体是 WireMessage 数组（system 提示 + 文本协议渲染后的 user/assistant），
 *   由 MattermostModel 组装好；本服务器只透传给 DeepSeek。
 * - `GET /api/v4/users/me` 与 `GET /plugins/aslead-chatgpt/checkUserShow`
 *   分别喂 /user 与 /usage 两个 slash 命令，返回任意 JSON 即可。
 *
 * 调试面：每轮对话进监视器（InspectorHub），浏览器打开
 * `http://127.0.0.1:<port>/` 实时看请求消息、原始回复与协议解析结论。
 */

export interface FakeMattermostOptions {
  /** DeepSeek / OpenAI 兼容地址。 */
  baseUrl: string;
  apiKey: string;
  model: string;
  timeout?: number;
  /**
   * 后台转发函数；默认转发 DeepSeek chat/completions（非流式，对齐
   * Mattermost 插件的整段返回）。测试注入假实现即可离线跑。
   */
  forward?: ForwardFn;
  /** 监视器环形缓冲容量。 */
  capacity?: number;
  /** 每个请求一行日志；不传则打 stdout。 */
  log?: (line: string) => void;
}

export interface ForwardResult {
  content: string;
  usage?: Record<string, unknown> | null;
}

export type ForwardFn = (
  messages: WireMessage[],
) => Promise<ForwardResult>;

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function extractContent(data: unknown): string {
  if (!isRecord(data)) {
    throw new Error(`DeepSeek 响应不是对象: ${String(data).slice(0, 200)}`);
  }
  const choices = data["choices"];
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new Error(
      `DeepSeek 响应缺少 choices: ${JSON.stringify(data).slice(0, 200)}`,
    );
  }
  const message = isRecord(choices[0]) ? choices[0]["message"] : null;
  if (!isRecord(message)) {
    throw new Error("DeepSeek 响应缺少 message");
  }
  const content = message["content"];
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (isRecord(part) ? String(part["text"] ?? "") : ""))
      .join("");
  }
  throw new Error("DeepSeek 响应的 message.content 不是文本");
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function sendJson(
  response: ServerResponse,
  status: number,
  payload: unknown,
): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
}

export function createFakeMattermostServer(
  options: FakeMattermostOptions,
): Server {
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  const hub = new InspectorHub(options.capacity);
  const log =
    options.log ??
    ((line: string) => {
      console.log(line);
    });

  const forward: ForwardFn =
    options.forward ??
    (async (messages) => {
      const data = await httpPostJson(
        chatCompletionsUrl(options.baseUrl),
        requestHeaders(options.apiKey),
        {
          model: options.model,
          messages,
          stream: false,
        },
        timeout,
      );
      return {
        content: extractContent(data),
        usage:
          isRecord(data) && isRecord(data["usage"])
            ? (data["usage"] as Record<string, unknown>)
            : null,
      };
    });

  return createServer((request, response) => {
    // 监视器自己的路由先接管（/、/inspector、/inspector/events…）。
    if (hub.handleRequest(request, response)) {
      return;
    }
    void (async () => {
      const url = request.url ?? "/";
      const method = request.method ?? "GET";
      const route = url.split("?")[0] ?? "/";

      try {
        // 主契约：插件对话端点。key（sendMessageToLLM / sendMessageToGemini…）
        // 与 query 一律不区分——模型选择由 DeepSeek 侧的 env 决定。
        if (
          method === "POST" &&
          route.startsWith("/plugins/aslead-chatgpt/")
        ) {
          const body = await readBody(request);
          let messages: WireMessage[];
          try {
            const parsed: unknown = JSON.parse(body);
            if (
              !Array.isArray(parsed) ||
              parsed.some((item) => !isRecord(item))
            ) {
              throw new Error("请求体必须是 WireMessage 数组");
            }
            messages = parsed.map((item) => ({
              role: String((item as Record<string, unknown>)["role"] ?? ""),
              content: String(
                (item as Record<string, unknown>)["content"] ?? "",
              ),
            }));
          } catch (error) {
            sendJson(response, 400, {
              error: `无法解析请求体: ${
                error instanceof Error ? error.message : String(error)
              }`,
            });
            return;
          }

          const started = Date.now();
          try {
            const result = await forward(messages);
            const record = hub.add({
              timestamp: started,
              durationMs: Date.now() - started,
              route,
              messages,
              respMessage: result.content,
              usage: result.usage ?? null,
              parsed: buildParsed(result.content),
              error: null,
            });
            log(
              `[fake-mm] #${record.id} ${route} ← ${messages.length} 条消息，` +
                `回复 ${result.content.length} 字符`,
            );
            sendJson(response, 200, { respMessage: result.content });
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            hub.add({
              timestamp: started,
              durationMs: Date.now() - started,
              route,
              messages,
              respMessage: null,
              usage: null,
              parsed: { ok: false },
              error: message,
            });
            log(`[fake-mm] ${method} ${route} 后台失败: ${message}`);
            sendJson(response, 500, { error: message });
          }
          return;
        }

        // /user 命令用：返回最小可打印的用户对象。
        if (method === "GET" && route === "/api/v4/users/me") {
          sendJson(response, 200, {
            id: "fake-user-id",
            username: "fake-user",
            nickname: "fake-user",
            email: "fake@example.com",
          });
          return;
        }

        // /usage 命令用：真实插件的字段没有消费方，空对象足够。
        if (
          method === "GET" &&
          route === "/plugins/aslead-chatgpt/checkUserShow"
        ) {
          sendJson(response, 200, {});
          return;
        }

        sendJson(response, 404, { error: `伪 API 未实现该端点: ${route}` });
      } catch (error) {
        log(
          `[fake-mm] ${method} ${route} 失败: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        sendJson(response, 500, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
  });
}

function main(): void {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.resolve(here, "..", "..");
  const repositoryRoot = path.resolve(projectRoot, "..", "..");
  loadEnvFiles([
    path.join(process.cwd(), ".env"),
    path.join(projectRoot, ".env"),
    path.join(repositoryRoot, ".env"),
  ]);

  const apiKey = (process.env["DEEPSEEK_API_KEY"] ?? "").trim();
  if (!apiKey) {
    console.error("✗ 未找到 DEEPSEEK_API_KEY");
    console.error(
      "请在 02-typescript-codecli/.env 或仓库根目录 .env 中填写，或 export DEEPSEEK_API_KEY=...",
    );
    process.exit(1);
  }

  const host = (process.env["FAKE_MM_HOST"] ?? "127.0.0.1").trim();
  const port = Number(
    (process.env["FAKE_MM_PORT"] ?? "8787").trim() || "8787",
  );

  const server = createFakeMattermostServer({
    baseUrl:
      (process.env["DEEPSEEK_BASE_URL"] ?? "").trim() ||
      "https://api.deepseek.com/v1",
    apiKey,
    model: (process.env["DEEPSEEK_MODEL"] ?? "").trim() || "deepseek-chat",
  });

  server.listen(port, host, () => {
    console.log(`[fake-mm] 伪 Mattermost API 已启动`);
    console.log(`[fake-mm]   后端: ${process.env["DEEPSEEK_MODEL"] ?? "deepseek-chat"}`);
    console.log(`[fake-mm]   监听: http://${host}:${port}`);
    console.log(`[fake-mm]   监视器: http://${host}:${port}/  （实时对话记录）`);
    console.log(`[fake-mm] 下一步：把 config.json 的 BASE_URL 改成`);
    console.log(`[fake-mm]   "BASE_URL": "http://${host}:${port}"`);
    console.log(`[fake-mm] 然后照常运行 pnpm dev。Ctrl+C 停止。`);
  });
}

// 直接执行时启动；被测试 import 时只取工厂函数。
if (
  process.argv[1] !== undefined &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main();
}
