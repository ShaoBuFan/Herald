import { randomUUID } from "node:crypto";

/**
 * 事件日志的词汇表。
 *
 * 设计立场（对应待决清单 0008，参考件）：**日志是真相，循环读投影。**
 * 消息数组不再是状态本体——内核发生的一切都追加成事件，
 * 模型看到的上下文由 projection.ts 从事件派生。
 *
 * 这样做的直接收益（也是阶段二文档里那四种场景的答案）：
 * - 进程被杀：JSONL 少了尾行也能读，未完成配对由 agent 启动时修复；
 * - 想回滚：forkFrom(eventId) 取前缀即可；
 * - 想审计：工具声明增删、模型切换、压缩都在日志里；
 * - 想喂两个模型：对同一份事件跑两次投影即可。
 */

export type Usage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
};

export type ToolCallRecord = {
  callId: string;
  name: string;
  /** 原始 JSON 文本；解析与校验发生在执行边界（agent.ts），日志层不解释它。 */
  argumentsText: string;
};

/**
 * 助手消息如何收场。
 * `length` 表示输出被 token 上限截断——此时携带的工具调用参数可能不完整，
 * 批次语义据此整批拒绝执行（对应待决清单 0010）。
 */
export type AssistantStopReason = "stop" | "length" | "aborted" | "error";

/**
 * 工具调用的结构化结论。
 * 内核不把「被拒绝」「参数非法」「工具故障」压成同一种错误字符串
 * （对应待决清单 0011）：UI 可以按 outcome 渲染，模型看到的是回灌文本。
 */
export type ToolOutcome =
  | "ok"
  | "error"
  | "denied"
  | "unknown_tool"
  | "invalid_args"
  | "truncated"
  | "aborted";

export interface KernelEventBase {
  /** 事件 id：fork 与压缩切点都引用它。 */
  readonly id: string;
  readonly timestamp: number;
}

export type KernelEvent = KernelEventBase &
  (
    | { type: "session_started"; cwd?: string }
    | { type: "user_message"; content: string; source: "user" | "steer" }
    | {
        type: "assistant_message";
        text: string;
        thinking: string;
        toolCalls: readonly ToolCallRecord[];
        stopReason: AssistantStopReason;
        errorMessage?: string;
        usage?: Usage;
      }
    | {
        type: "tool_result";
        callId: string;
        toolName: string;
        outcome: ToolOutcome;
        /** 给模型看的文本；给 UI 的结构化数据放 details，不进模型上下文。 */
        content: string;
        details?: unknown;
        errorMessage?: string;
      }
    | {
        type: "tool_loadout_changed";
        active: readonly string[];
        added: readonly string[];
        removed: readonly string[];
      }
    | { type: "model_changed"; model: string }
    | {
        type: "compacted";
        summary: string;
        /** 保留区间从这条事件起；null 表示此前的内容全部由摘要替代。 */
        firstKeptEventId: string | null;
      }
  );

export function makeEventId(): string {
  return randomUUID();
}
