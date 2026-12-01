import {
  makeEventId,
  type AssistantStopReason,
  type KernelEvent,
  type ToolCallRecord,
  type ToolOutcome,
  type Usage,
} from "./events.js";
import { EventStore, findUnansweredToolCalls } from "./store.js";
import { project, type ProjectionRequest } from "./projection.js";
import type { ModelStreamAdapter, StreamEvent } from "./adapter.js";
import { ToolRegistry, type Tool, type ToolOutput } from "./tools.js";

/**
 * 权限缝：内核不判断政策，只保证「副作用发生前外部有机会说不」。
 * 策略（模式、路径围栏、命令前缀）由 app 层作为 authz 函数填进来。
 * 拒绝是结构化结论（outcome: "denied"），不是异常（对应待决清单 0011）。
 */
export interface AuthzRequest {
  toolName: string;
  arguments: Record<string, unknown>;
}

export type AuthzDecision =
  | { decision: "allow" }
  | { decision: "deny"; reason: string };

export type AuthzFn = (
  request: AuthzRequest,
) => Promise<AuthzDecision> | AuthzDecision;

/**
 * 内核发给 UI 的运行时事件。它是 UI 流，不是日志——顺序按完成序，别拿它当审计。
 * 终态契约：每个 run 以 run_finished / run_failed 恰好其一收尾
 * （aborted 与 max_rounds 也发 run_finished——它们是「这轮结束了」，
 * 不是「这轮失败了」）。落盘失败不走事件流，走 run() 的 Promise 拒绝。
 */
export type AgentEvent =
  | { type: "run_started"; prompt: string }
  | { type: "assistant_delta"; kind: "text" | "thinking"; delta: string }
  | { type: "tool_call_declared"; callId: string; name: string }
  | { type: "tool_call_arguments_delta"; callId: string; delta: string }
  | { type: "tool_result_recorded"; callId: string; toolName: string; outcome: ToolOutcome }
  | { type: "assistant_completed"; stopReason: AssistantStopReason; text: string }
  | { type: "run_finished"; text: string }
  | { type: "run_failed"; message: string };

export type RunStopKind =
  | "completed"
  | "max_rounds"
  | "aborted"
  | "error"
  | "terminated";

export interface RunResult {
  /** 最后一条助手文本。 */
  text: string;
  stopKind: RunStopKind;
  rounds: number;
}

export interface KernelAgentOptions {
  store: EventStore;
  adapter: ModelStreamAdapter;
  system: string;
  tools?: readonly Tool[];
  authz?: AuthzFn;
  /** 记录到 model_changed 事件；不传则不记。 */
  model?: string;
  maxRounds?: number;
  onEvent?: (event: AgentEvent) => void;
}

const DEFAULT_MAX_ROUNDS = 150;

/**
 * v2 内核循环。
 *
 * 与 v1 的本质差别：
 * - 状态真相是 store 的事件日志，每轮请求由 project() 派生；
 * - 循环消费语义流事件（delta 实时上抛），而不是等完整 turn；
 * - 工具批次有结构化语义（见 executeBatch）；
 * - 权限拒绝、未知工具、参数非法都是结构化 outcome，循环不中断。
 */
export class KernelAgent {
  readonly store: EventStore;
  readonly registry: ToolRegistry;

  private readonly adapter: ModelStreamAdapter;
  private readonly system: string;
  private readonly authz?: AuthzFn;
  private readonly model?: string;
  private readonly maxRounds: number;
  private readonly onEvent?: (event: AgentEvent) => void;

  private readonly steerQueue: string[] = [];
  private abortController: AbortController | null = null;
  private running = false;
  private lastLoadout: readonly string[];

  constructor(options: KernelAgentOptions) {
    this.store = options.store;
    this.adapter = options.adapter;
    this.system = options.system;
    this.authz = options.authz;
    this.model = options.model;
    this.maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS;
    this.onEvent = options.onEvent;
    this.registry = new ToolRegistry(options.tools ?? []);
    // 从日志恢复上次记录的工具集（与 recordModelIfChanged 同一思路）：
    // 否则每次进程重启都会重复记一条「全部新增」的 loadout 事件。
    this.lastLoadout = lastLoadoutFromLog(options.store.events);
  }

  isRunning(): boolean {
    return this.running;
  }

  /**
   * steering：入队，在下一个排空点（每轮请求前）作为
   * source=steer 的 user_message 进入日志。
   */
  steer(text: string): void {
    const trimmed = text.trim();
    if (trimmed) {
      this.steerQueue.push(trimmed);
    }
  }

  abort(): void {
    this.abortController?.abort();
  }

  async run(prompt: string): Promise<RunResult> {
    if (this.running) {
      throw new Error("agent 已在运行中");
    }
    const trimmed = prompt.trim();
    if (!trimmed) {
      throw new Error("prompt 不能为空");
    }

    this.running = true;
    const controller = new AbortController();
    this.abortController = controller;
    this.emit({ type: "run_started", prompt: trimmed });

    try {
      // 上次运行可能死在「assistant 发了调用、结果没写完」之间——
      // 先补齐配对，保证第一轮请求的调用/结果严格成对。
      this.repairUnansweredToolCalls();
      this.recordModelIfChanged();
      this.store.append({
        type: "user_message",
        id: makeEventId(),
        timestamp: Date.now(),
        content: trimmed,
        source: "user",
      });
      let result: RunResult;
      try {
        result = await this.turnLoop(controller.signal);
      } finally {
        // 循环从哪条路径退出（completed/aborted/error/异常）都要把挂起的
        // 落盘等完。「日志为真相」的立场下，写失败不能被静默吞掉——
        // 否则内存态照常前进，日志悄悄缺行，分叉在中间、loadFile 查不出来。
        // 落盘失败以 run() 的 Promise 拒绝上抛，不挤占事件流的终态契约。
        await this.store.settle();
      }
      return result;
    } finally {
      this.running = false;
      this.abortController = null;
    }
  }

  /**
   * 压缩也是日志事件，不是内存里悄悄截断（对应待决清单 0008 的立场：日志为真相）。
   * 摘要怎么生成是 app 层的事（可以用同一个 adapter 另发一次请求）；
   * 内核只负责把摘要与切点记下来。
   */
  async compact(options: {
    summary: string;
    keepLastUserMessages?: number;
  }): Promise<void> {
    // 运行中压缩会制造错位：app 层的摘要对应调用时刻的快照，而日志还在
    // 继续追加（批次结果要等批次结束才落盘），下一轮投影会在半途切换视图。
    if (this.running) {
      throw new Error("compact 不能在运行中调用：摘要快照与日志追加会错位");
    }
    const summary = options.summary.trim();
    if (!summary) {
      throw new Error("compact: summary 不能为空");
    }
    const firstKeptEventId = cutEventId(
      this.store.events,
      options.keepLastUserMessages ?? 1,
    );
    this.store.append({
      type: "compacted",
      id: makeEventId(),
      timestamp: Date.now(),
      summary,
      firstKeptEventId,
    });
    await this.store.settle();
  }

  private emit(event: AgentEvent): void {
    this.onEvent?.(event);
  }

  private repairUnansweredToolCalls(): void {
    const unanswered = findUnansweredToolCalls(this.store.events);
    for (const call of unanswered) {
      this.store.append({
        type: "tool_result",
        id: makeEventId(),
        timestamp: Date.now(),
        callId: call.callId,
        toolName: call.name,
        outcome: "aborted",
        content: "上一次运行在中断点结束，这个工具调用没有执行。",
      });
    }
  }

  private recordModelIfChanged(): void {
    if (!this.model) {
      return;
    }
    const last = [...this.store.events]
      .reverse()
      .find((event) => event.type === "model_changed");
    if (last?.type === "model_changed" && last.model === this.model) {
      return;
    }
    this.store.append({
      type: "model_changed",
      id: makeEventId(),
      timestamp: Date.now(),
      model: this.model,
    });
  }

  private drainSteering(): void {
    while (this.steerQueue.length > 0) {
      const text = this.steerQueue.shift();
      if (!text) {
        continue;
      }
      this.store.append({
        type: "user_message",
        id: makeEventId(),
        timestamp: Date.now(),
        content: text,
        source: "steer",
      });
    }
  }

  private recordLoadout(): void {
    const active = this.registry.list().map((tool) => tool.name);
    const added = active.filter((name) => !this.lastLoadout.includes(name));
    const removed = this.lastLoadout.filter(
      (name) => !active.includes(name),
    );
    if (added.length === 0 && removed.length === 0) {
      return;
    }
    this.store.append({
      type: "tool_loadout_changed",
      id: makeEventId(),
      timestamp: Date.now(),
      active,
      added,
      removed,
    });
    this.lastLoadout = active;
  }

  private async turnLoop(signal: AbortSignal): Promise<RunResult> {
    let lastText = "";

    for (let round = 1; round <= this.maxRounds; round += 1) {
      this.drainSteering();
      this.recordLoadout();

      const request = project(this.store.events, {
        system: this.system,
        tools: this.registry.declarations(),
      });
      const draft = await this.collectDraft(
        this.adapter.stream(request, signal),
        signal,
      );

      this.store.append({
        type: "assistant_message",
        id: makeEventId(),
        timestamp: Date.now(),
        text: draft.text,
        thinking: draft.thinking,
        toolCalls: draft.toolCalls,
        stopReason: draft.stopReason,
        ...(draft.errorMessage === undefined
          ? {}
          : { errorMessage: draft.errorMessage }),
        ...(draft.usage === undefined ? {} : { usage: draft.usage }),
      });
      lastText = draft.text;
      this.emit({
        type: "assistant_completed",
        stopReason: draft.stopReason,
        text: draft.text,
      });

      if (draft.stopReason === "error") {
        this.emit({ type: "run_failed", message: draft.errorMessage ?? "未知错误" });
        return { text: draft.text, stopKind: "error", rounds: round };
      }
      if (draft.stopReason === "aborted" || signal.aborted) {
        this.emit({ type: "run_finished", text: draft.text });
        return { text: draft.text, stopKind: "aborted", rounds: round };
      }
      if (draft.toolCalls.length === 0) {
        this.emit({ type: "run_finished", text: draft.text });
        return { text: draft.text, stopKind: "completed", rounds: round };
      }

      const terminated = await this.executeBatch(
        draft.toolCalls,
        draft.stopReason,
        signal,
      );
      if (terminated) {
        this.emit({ type: "run_finished", text: draft.text });
        return { text: draft.text, stopKind: "terminated", rounds: round };
      }
    }

    this.emit({ type: "run_finished", text: lastText });
    return { text: lastText, stopKind: "max_rounds", rounds: this.maxRounds };
  }

  /**
   * 消费语义流事件，拼装助手草稿。
   * delta 逐个上抛给 UI；completed/failed 之后的流尾不再产生内容。
   */
  private async collectDraft(
    stream: AsyncIterable<StreamEvent>,
    signal: AbortSignal,
  ): Promise<{
    text: string;
    thinking: string;
    toolCalls: ToolCallRecord[];
    stopReason: AssistantStopReason;
    errorMessage?: string;
    usage?: Usage;
  }> {
    const textParts: string[] = [];
    const thinkingParts: string[] = [];
    const slots = new Map<
      number,
      { callId: string; name: string; argumentsText: string }
    >();
    const order: number[] = [];
    let completion: { stopReason: "stop" | "length"; usage?: Usage } | null =
      null;
    let failure: string | null = null;

    // switch 内联在循环体里：赋值与读取同属一个作用域，TS 的收窄才成立
    // （提取成闭包会让 completion 被收窄成 never）。
    try {
      for await (const event of stream) {
        switch (event.type) {
          case "text_delta":
            textParts.push(event.delta);
            this.emit({ type: "assistant_delta", kind: "text", delta: event.delta });
            break;
          case "thinking_delta":
            thinkingParts.push(event.delta);
            this.emit({
              type: "assistant_delta",
              kind: "thinking",
              delta: event.delta,
            });
            break;
          case "tool_call_declared":
            if (!slots.has(event.slot)) {
              order.push(event.slot);
            }
            slots.set(event.slot, {
              callId: event.callId,
              name: event.name,
              argumentsText: "",
            });
            this.emit({
              type: "tool_call_declared",
              callId: event.callId,
              name: event.name,
            });
            break;
          case "tool_call_arguments_delta": {
            const slot = slots.get(event.slot);
            if (slot) {
              slot.argumentsText += event.delta;
              this.emit({
                type: "tool_call_arguments_delta",
                callId: slot.callId,
                delta: event.delta,
              });
            }
            break;
          }
          case "tool_call_completed": {
            if (!slots.has(event.slot)) {
              order.push(event.slot);
            }
            slots.set(event.slot, {
              callId: event.call.callId,
              name: event.call.name,
              argumentsText: event.call.argumentsText,
            });
            break;
          }
          case "completed":
            completion = {
              stopReason: event.stopReason,
              ...(event.usage === undefined ? {} : { usage: event.usage }),
            };
            break;
          case "failed":
            failure = event.message;
            break;
        }
      }
    } catch (error) {
      // 契约是 adapter 不抛错；这里兜底转成 failed，日志保持一致。
      if (!signal.aborted) {
        failure = errorMessage(error);
      }
    }

    const seenCallIds = new Set<string>();
    const toolCalls = order
      .map((slot) => {
        const entry = slots.get(slot);
        if (!entry) {
          return null;
        }
        return {
          callId: entry.callId,
          name: entry.name,
          argumentsText: entry.argumentsText,
        };
      })
      .filter((call): call is ToolCallRecord => call !== null)
      // 模型偶尔会对不同 slot 重复同一 callId：重复条目会让半配对修复
      // （按 callId 记账）与下一轮的 tool 配对双双错位，只认第一次声明。
      .filter((call) => {
        if (seenCallIds.has(call.callId)) {
          return false;
        }
        seenCallIds.add(call.callId);
        return true;
      });

    const text = textParts.join("");
    const thinking = thinkingParts.join("");

    if (signal.aborted) {
      // 中止：部分文本照记（模型下一轮知道自己说过什么），调用一律不执行。
      return { text, thinking, toolCalls: [], stopReason: "aborted" };
    }
    if (failure !== null) {
      return {
        text,
        thinking,
        toolCalls: [],
        stopReason: "error",
        errorMessage: failure,
      };
    }
    if (!completion) {
      return {
        text,
        thinking,
        toolCalls: [],
        stopReason: "error",
        errorMessage: "流在完成前结束（适配器契约违规）",
      };
    }
    return {
      text,
      thinking,
      toolCalls,
      stopReason: completion.stopReason,
      ...(completion.usage === undefined ? {} : { usage: completion.usage }),
    };
  }

  /**
   * 工具批次语义（对应待决清单 0010，参考立场取 Pi 的答案）：
   * - 先顺序 preflight：解析参数 → 查工具 → 权限缝；被拒的调用不执行；
   * - 任一工具 sequential 则整批串行，否则并发执行；
   * - UI 事件按完成顺序，日志按 assistant 源顺序落盘；
   * - stopReason=length 时整批拒绝执行（参数可能被截断）；
   * - 整批 terminate 才提前结束，混合批次继续。
   */
  private async executeBatch(
    calls: readonly ToolCallRecord[],
    stopReason: AssistantStopReason,
    signal: AbortSignal,
  ): Promise<boolean> {
    type Prepared =
      | {
          call: ToolCallRecord;
          kind: "executable";
          tool: Tool;
          args: Record<string, unknown>;
        }
      | {
          call: ToolCallRecord;
          kind: "final";
          outcome: ToolOutcome;
          content: string;
        };

    const prepared: Prepared[] = [];
    for (const call of calls) {
      if (stopReason === "length") {
        prepared.push({
          call,
          kind: "final",
          outcome: "truncated",
          content: `工具调用 ${call.name} 未执行：上一条回复被输出上限截断，参数可能不完整。请重新发起完整调用。`,
        });
        continue;
      }

      let args: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(call.argumentsText || "{}");
        if (
          typeof parsed !== "object" ||
          parsed === null ||
          Array.isArray(parsed)
        ) {
          throw new Error("参数必须是 JSON 对象");
        }
        args = parsed as Record<string, unknown>;
      } catch (error) {
        prepared.push({
          call,
          kind: "final",
          outcome: "invalid_args",
          content: `工具调用 ${call.name} 的参数不是合法 JSON 对象：${errorMessage(error)}`,
        });
        continue;
      }

      const tool = this.registry.get(call.name);
      if (!tool) {
        prepared.push({
          call,
          kind: "final",
          outcome: "unknown_tool",
          content: `未知工具：${call.name}`,
        });
        continue;
      }

      if (this.authz) {
        let decision: AuthzDecision;
        try {
          decision = await this.authz({
            toolName: call.name,
            arguments: args,
          });
        } catch (error) {
          // 内核对权限缝的保证是「副作用发生前外部有机会说不」；
          // authz 自身失败时这个保证无法成立，按 fail-closed 处理：
          // 拒绝执行、异常如实回灌，而不是把异常炸出循环。
          prepared.push({
            call,
            kind: "final",
            outcome: "denied",
            content: `权限检查失败（authz 抛出异常），按拒绝处理：${errorMessage(error)}`,
          });
          continue;
        }
        if (decision.decision === "deny") {
          prepared.push({
            call,
            kind: "final",
            outcome: "denied",
            content: `工具调用被拒绝：${decision.reason}`,
          });
          continue;
        }
      }

      prepared.push({ call, kind: "executable", tool, args });
    }

    const results: (ToolResultRecord | undefined)[] = new Array(
      prepared.length,
    ).fill(undefined);

    const runOne = async (
      item: Prepared,
      index: number,
    ): Promise<void> => {
      const record = await this.runPrepared(item, signal);
      results[index] = record;
    };

    const forceSequential = prepared.some(
      (item) =>
        item.kind === "executable" && item.tool.executionMode === "sequential",
    );

    if (forceSequential) {
      for (let index = 0; index < prepared.length; index += 1) {
        const item = prepared[index];
        if (item) {
          await runOne(item, index);
        }
      }
    } else {
      await Promise.all(prepared.map((item, index) => runOne(item, index)));
    }

    // 源序落盘：日志里结果与调用严格按 assistant 声明顺序成对。
    let allTerminate = results.length > 0;
    for (let index = 0; index < prepared.length; index += 1) {
      const record = results[index];
      const item = prepared[index];
      if (!record || !item) {
        allTerminate = false;
        continue;
      }
      this.store.append({
        type: "tool_result",
        id: makeEventId(),
        timestamp: Date.now(),
        callId: record.callId,
        toolName: record.toolName,
        outcome: record.outcome,
        content: record.content,
        ...(record.details === undefined ? {} : { details: record.details }),
        ...(record.errorMessage === undefined
          ? {}
          : { errorMessage: record.errorMessage }),
      });
      if (record.terminate !== true) {
        allTerminate = false;
      }
    }
    return allTerminate;
  }

  private async runPrepared(
    item:
      | {
          call: ToolCallRecord;
          kind: "executable";
          tool: Tool;
          args: Record<string, unknown>;
        }
      | {
          call: ToolCallRecord;
          kind: "final";
          outcome: ToolOutcome;
          content: string;
        },
    signal: AbortSignal,
  ): Promise<ToolResultRecord> {
    if (item.kind === "final") {
      const record: ToolResultRecord = {
        callId: item.call.callId,
        toolName: item.call.name,
        outcome: item.outcome,
        content: item.content,
        terminate: false,
      };
      this.emit({
        type: "tool_result_recorded",
        callId: record.callId,
        toolName: record.toolName,
        outcome: record.outcome,
      });
      return record;
    }

    const call = item.call;
    const settled = await this.executeTool(call, item.tool, item.args, signal);
    this.emit({
      type: "tool_result_recorded",
      callId: settled.callId,
      toolName: settled.toolName,
      outcome: settled.outcome,
    });
    return settled;
  }

  private async executeTool(
    call: ToolCallRecord,
    tool: Tool,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<ToolResultRecord> {
    if (signal.aborted) {
      return abortedRecord(call);
    }
    try {
      const output = await tool.execute(args, { signal });
      return normalizeOutput(call, output);
    } catch (error) {
      if (signal.aborted) {
        return abortedRecord(call);
      }
      return {
        callId: call.callId,
        toolName: call.name,
        outcome: "error",
        content: `工具 ${call.name} 执行失败：${errorMessage(error)}`,
        errorMessage: errorMessage(error),
        terminate: false,
      };
    }
  }
}

interface ToolResultRecord {
  callId: string;
  toolName: string;
  outcome: ToolOutcome;
  content: string;
  details?: unknown;
  errorMessage?: string;
  terminate: boolean;
}

function normalizeOutput(
  call: ToolCallRecord,
  output: ToolOutput,
): ToolResultRecord {
  return {
    callId: call.callId,
    toolName: call.name,
    outcome: output.isError === true ? "error" : "ok",
    content: output.content,
    ...(output.details === undefined ? {} : { details: output.details }),
    terminate: output.terminate === true,
  };
}

function abortedRecord(call: ToolCallRecord): ToolResultRecord {
  return {
    callId: call.callId,
    toolName: call.name,
    outcome: "aborted",
    content: "运行已中止，工具调用没有执行。",
    terminate: false,
  };
}

/** 压缩切点：倒数第 keep 条真实用户输入（source=user，steer 不计）的 id；没有则 null（全量替代）。 */
function cutEventId(
  events: readonly KernelEvent[],
  keep: number,
): string | null {
  const userIds: string[] = [];
  for (const event of events) {
    if (event.type === "user_message" && event.source === "user") {
      userIds.push(event.id);
    }
  }
  if (userIds.length === 0) {
    return null;
  }
  const index = Math.max(0, userIds.length - keep);
  return userIds[index] ?? null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 从日志恢复上次记录的工具集，重启后不重复记一条「全部新增」的 loadout 事件。 */
function lastLoadoutFromLog(
  events: readonly KernelEvent[],
): readonly string[] {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type === "tool_loadout_changed") {
      return event.active;
    }
  }
  return [];
}

// 供 projection 的类型引用（仅类型依赖，无运行时耦合）。
export type { ProjectionRequest } from "./projection.js";
