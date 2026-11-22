import type { ToolCallRecord, Usage } from "./events.js";
import type { ProjectionRequest } from "./projection.js";

/**
 * 流式适配器的语义契约。
 *
 * 关键取舍（对应待决清单 0009）：**循环消费的是语义流事件，不是 wire 帧。**
 * SSE 帧边界、`data: [DONE]`、tool_call 分片按 index 累加——这些 wire 知识
 * 全部留在 adapter（见 openai-stream.ts）；内核在这里只看到「文本长出了一截」
 * 「第 N 个工具调用声明了名字」这类可决策的语义事件。
 *
 * 契约：
 * - stream 不得抛错（AbortError 除外，见下）；失败用 `failed` 事件收尾。
 * - `completed` / `failed` 恰好其一出现一次，且是最后一个事件。
 * - 每个 slot 必须先 `tool_call_declared` 才会有 `tool_call_arguments_delta`。
 * - 同一调用的 slot 号在整个流内保持一致：`tool_call_completed` 不得重编号
 *   （内核按 slot 号把 completed 与 declared/arguments_delta 关联）。
 *   只发 completed、不发 declared 的极简 adapter 也合法。
 * - 被中止时允许静默结束（不发 completed/failed）——内核据此判 aborted。
 * - `tool_call_completed` 的 call 是权威值：内核不做 index 累加，只认它。
 */
export type StreamEvent =
  | { type: "text_delta"; delta: string }
  | { type: "thinking_delta"; delta: string }
  | { type: "tool_call_declared"; slot: number; callId: string; name: string }
  | { type: "tool_call_arguments_delta"; slot: number; delta: string }
  | { type: "tool_call_completed"; slot: number; call: ToolCallRecord }
  | { type: "completed"; stopReason: "stop" | "length"; usage?: Usage }
  | { type: "failed"; message: string };

export interface ModelStreamAdapter {
  stream(
    request: ProjectionRequest,
    signal?: AbortSignal,
  ): AsyncIterable<StreamEvent>;
}
