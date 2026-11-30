import type { JsonObject } from "./tools.js";
import type { KernelEvent, ToolCallRecord } from "./events.js";

/**
 * 投影：从事件日志派生「这一次模型请求看到什么」。
 *
 * 这是纯函数——同一份事件永远得到同一份请求。换模型、换格式、换裁剪策略，
 * 都改这里或 adapter，日志不动。这就是「日志为真相」的兑现方式。
 *
 * 参考立场（对照 Pi 的做法）：系统提示与工具声明**不**写进 transcript，
 * 每次 projection 由调用方给定；但工具声明的增删以 tool_loadout_changed
 * 事件留痕，回放日志仍能还原「当时模型被允许调用什么」。
 */
export type ToolDeclaration = {
  name: string;
  description: string;
  parameters: JsonObject;
};

export type KernelMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | {
      role: "assistant";
      text: string;
      /** 是否回传给模型由 adapter 决定（DeepSeek 回传 reasoning_content 会 400）。 */
      thinking: string;
      toolCalls: readonly ToolCallRecord[];
    }
  | {
      role: "tool_result";
      callId: string;
      toolName: string;
      content: string;
      isError: boolean;
    };

export interface ProjectionOptions {
  system: string;
  tools?: readonly ToolDeclaration[];
}

export interface ProjectionRequest {
  system: string;
  messages: readonly KernelMessage[];
  tools: readonly ToolDeclaration[];
}

export function project(
  events: readonly KernelEvent[],
  options: ProjectionOptions,
): ProjectionRequest {
  const messages: KernelMessage[] = [];

  // 只认最后一次压缩：摘要替代此前的一切，保留区间从 firstKeptEventId 起。
  let compactIndex = -1;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type === "compacted") {
      compactIndex = index;
      break;
    }
  }

  if (compactIndex >= 0) {
    const compacted = events[compactIndex];
    if (compacted?.type !== "compacted") {
      throw new Error("unreachable: compactIndex 指向的事件不是 compacted");
    }
    messages.push({ role: "system", content: compacted.summary });
    const keptStart = compacted.firstKeptEventId
      ? events.findIndex((event) => event.id === compacted.firstKeptEventId)
      : compactIndex;
    const start = keptStart === -1 ? compactIndex + 1 : keptStart;
    for (let index = start; index < events.length; index += 1) {
      const event = events[index];
      if (event && event.type !== "compacted") {
        collect(event, messages);
      }
    }
  } else {
    for (const event of events) {
      collect(event, messages);
    }
  }

  return {
    system: options.system,
    messages,
    tools: options.tools ?? [],
  };
}

function collect(event: KernelEvent, messages: KernelMessage[]): void {
  switch (event.type) {
    case "session_started":
    case "model_changed":
    case "tool_loadout_changed":
      // 元数据：审计用，不进模型上下文。
      return;
    case "compacted":
      // 由 project 顶部统一处理；防御性跳过。
      return;
    case "user_message":
      messages.push({ role: "user", content: event.content });
      return;
    case "assistant_message":
      // 报错且什么都没产生的消息回传没有意义；有部分文本则保留，
      // 让模型知道自己说过什么。
      if (event.text || event.toolCalls.length > 0) {
        messages.push({
          role: "assistant",
          text: event.text,
          thinking: event.thinking,
          toolCalls: event.toolCalls,
        });
      }
      return;
    case "tool_result":
      messages.push({
        role: "tool_result",
        callId: event.callId,
        toolName: event.toolName,
        content: event.content,
        isError: event.outcome !== "ok",
      });
      return;
  }
}
