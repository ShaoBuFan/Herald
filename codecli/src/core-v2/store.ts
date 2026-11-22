import { appendFile, readFile } from "node:fs/promises";

import { makeEventId, type KernelEvent, type ToolCallRecord } from "./events.js";

/**
 * 事件存储：内存数组 + 可选 JSONL 落盘。
 *
 * - 单写者：只有 agent 循环（与显式的 compact/repair）会追加，
 *   顺序由内部的写链条保证，不做并发写竞争处理。
 * - 追加即落盘：bindFile 之后每个事件追加一行 JSON，
 *   「崩溃少了尾行」由 loadFile 的容错读取兜住，而不是靠 fsync。
 *   这是参考件的取舍：换更强保证时应换成「写前 tmp + rename」或按段校验。
 */
export class EventStore {
  private readonly items: KernelEvent[];
  private filePath: string | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private writeError: unknown = null;

  constructor(items: readonly KernelEvent[] = []) {
    this.items = [...items];
  }

  /** 新会话：可选绑定文件并写入 session_started 头事件。 */
  static start(options: { file?: string; cwd?: string } = {}): EventStore {
    const store = new EventStore();
    if (options.file) {
      store.bindFile(options.file);
    }
    store.append({
      type: "session_started",
      id: makeEventId(),
      timestamp: Date.now(),
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    });
    return store;
  }

  /**
   * 从 JSONL 恢复。尾部半行（写入中途被杀）被丢弃；
   * 中间的损坏行仍然抛错——那不是崩溃，是文件坏了。
   */
  static async loadFile(filePath: string): Promise<EventStore> {
    const text = await readFile(filePath, "utf8");
    const lines = text.split("\n");
    const events: KernelEvent[] = [];

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]?.trim();
      if (!line) {
        continue;
      }
      try {
        events.push(parseEventLine(line));
      } catch {
        const rest = lines.slice(index + 1);
        const isTrailingPartial = rest.every(
          (candidate) => candidate.trim() === "",
        );
        if (!isTrailingPartial) {
          throw new Error(
            `事件日志存在损坏行（${filePath}:${index + 1}），拒绝加载`,
          );
        }
        break;
      }
    }

    return new EventStore(events);
  }

  get events(): readonly KernelEvent[] {
    return this.items;
  }

  /** 之后每次 append 都会追加写入该文件（不重写既有内容）。 */
  bindFile(filePath: string): void {
    this.filePath = filePath;
  }

  append(event: KernelEvent): void {
    this.items.push(event);
    const path = this.filePath;
    if (path) {
      this.writeChain = this.writeChain
        .then(() => appendFile(path, `${JSON.stringify(event)}\n`, "utf8"))
        .catch((error: unknown) => {
          // 不在 append 里抛：调用方多半在循环中间。错误保留到 settle() 统一上抛。
          this.writeError = error;
        });
    }
  }

  /** 等待所有挂起的落盘完成；有写错误时在这里抛出。 */
  async settle(): Promise<void> {
    await this.writeChain;
    if (this.writeError !== null) {
      const error = this.writeError;
      this.writeError = null;
      throw error;
    }
  }

  /** 取某事件之前（含它）的前缀，得到一个未绑定文件的新存储。 */
  forkFrom(eventId: string): EventStore {
    const index = this.items.findIndex((event) => event.id === eventId);
    if (index === -1) {
      throw new Error(`forkFrom: 事件不存在: ${eventId}`);
    }
    return new EventStore(this.items.slice(0, index + 1));
  }
}

function parseEventLine(line: string): KernelEvent {
  const value: unknown = JSON.parse(line);
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    typeof (value as Record<string, unknown>)["type"] !== "string" ||
    typeof (value as Record<string, unknown>)["id"] !== "string" ||
    typeof (value as Record<string, unknown>)["timestamp"] !== "number"
  ) {
    throw new Error("不是合法的事件行");
  }
  const record = value as Record<string, unknown>;
  validateEventBody(record);
  return value as KernelEvent;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString);
}

/**
 * 逐字段校验。只验 type/id/timestamp 的公共头不够：一行缺 callId 的
 * tool_result 会顺利入日志，崩在很后面的 projection 里——损坏必须在
 * 行上定位。只查结构与字段类型，不做枚举 policing（给日志格式留演进余地）。
 */
function validateEventBody(value: Record<string, unknown>): void {
  switch (value["type"]) {
    case "session_started":
      return;
    case "user_message":
      if (!isString(value["content"]) || !isString(value["source"])) {
        break;
      }
      return;
    case "assistant_message": {
      const calls = value["toolCalls"];
      const callsOk =
        Array.isArray(calls) &&
        calls.every(
          (call) =>
            typeof call === "object" &&
            call !== null &&
            isString((call as Record<string, unknown>)["callId"]) &&
            isString((call as Record<string, unknown>)["name"]) &&
            isString((call as Record<string, unknown>)["argumentsText"]),
        );
      if (
        !isString(value["text"]) ||
        !isString(value["thinking"]) ||
        !callsOk ||
        !isString(value["stopReason"])
      ) {
        break;
      }
      return;
    }
    case "tool_result":
      if (
        !isString(value["callId"]) ||
        !isString(value["toolName"]) ||
        !isString(value["outcome"]) ||
        !isString(value["content"])
      ) {
        break;
      }
      return;
    case "tool_loadout_changed":
      if (
        !isStringArray(value["active"]) ||
        !isStringArray(value["added"]) ||
        !isStringArray(value["removed"])
      ) {
        break;
      }
      return;
    case "model_changed":
      if (!isString(value["model"])) {
        break;
      }
      return;
    case "compacted":
      if (
        !isString(value["summary"]) ||
        !(
          value["firstKeptEventId"] === null ||
          isString(value["firstKeptEventId"])
        )
      ) {
        break;
      }
      return;
    default:
      break;
  }
  throw new Error(`不是合法的 ${String(value["type"])} 事件`);
}

/**
 * 找出「assistant 发起了调用但没有对应 tool_result」的调用。
 * 进程被杀最常见的残留就是这种半配对；agent 启动时用它补写
 * outcome=aborted 的结果，保证下一轮请求的调用/结果严格配对。
 */
export function findUnansweredToolCalls(
  events: readonly KernelEvent[],
): ToolCallRecord[] {
  const answered = new Set<string>();
  const calls: ToolCallRecord[] = [];

  for (const event of events) {
    if (event.type === "tool_result") {
      answered.add(event.callId);
      continue;
    }
    if (event.type === "assistant_message") {
      for (const call of event.toolCalls) {
        calls.push(call);
      }
    }
  }

  return calls.filter((call) => !answered.has(call.callId));
}
