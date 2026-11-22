import type { StreamEvent } from "./adapter.js";
import type { ToolCallRecord, Usage } from "./events.js";
import type { ProjectionRequest } from "./projection.js";

/**
 * OpenAI 兼容（含 DeepSeek）chat/completions 的流式参考实现。
 *
 * 职责边界——wire 知识全部关在这里，内核永远看不到：
 * - SSE 帧解析与 `data: [DONE]`；
 * - tool_call 分片按 wire index 累加，凑齐 id+name 才发 tool_call_declared；
 * - usage 出现在哪个 chunk 就从哪里取；
 * - thinking（DeepSeek 的 reasoning_content）收进日志但**不回传**——
 *   DeepSeek 的输入 messages 带 reasoning_content 会 400。
 *
 * 与 Responses API 的差别值得记住：chat/completions 的工具调用没有
 * 「单个调用完成」的流内边界，只有 finish_reason 之后的整体确定。
 * 所以 tool_call_completed 全部在流尾补发——这是 wire 语义，不是偷懒。
 */
export type SseLineTransport = (
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
) => AsyncIterable<string>;

export interface OpenAIStreamAdapterOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  transport?: SseLineTransport;
  onDelta?: (delta: string) => void;
  onUsage?: (usage: Usage) => void;
}

interface WireSlot {
  callId: string;
  name: string;
  argumentsText: string;
  declared: boolean;
}

export class OpenAIStreamAdapter {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly model: string;
  private readonly onDelta?: (delta: string) => void;
  private readonly onUsage?: (usage: Usage) => void;
  private readonly transport: SseLineTransport;

  constructor(options: OpenAIStreamAdapterOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.onDelta = options.onDelta;
    this.onUsage = options.onUsage;
    this.transport = options.transport ?? fetchSseLines;
  }

  async *stream(
    request: ProjectionRequest,
    signal?: AbortSignal,
  ): AsyncIterable<StreamEvent> {
    const payload = buildChatPayload(this.model, request);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${this.apiKey}`,
      Accept: "text/event-stream",
    };

    let finishReason: string | null = null;
    let usage: Usage | undefined;
    const slots = new Map<number, WireSlot>();

    try {
      for await (const line of this.transport(
        `${this.baseUrl}/chat/completions`,
        headers,
        payload,
        signal,
      )) {
        if (!line || line.startsWith(":")) {
          continue;
        }
        if (!line.startsWith("data:")) {
          continue;
        }
        const dataText = line.slice(5).trim();
        if (dataText === "[DONE]") {
          break;
        }

        let chunk: unknown;
        try {
          chunk = JSON.parse(dataText);
        } catch {
          yield {
            type: "failed",
            message: `invalid SSE chunk: ${dataText.slice(0, 200)}`,
          };
          return;
        }
        if (!isRecord(chunk)) {
          yield {
            type: "failed",
            message: `invalid SSE chunk: ${dataText.slice(0, 200)}`,
          };
          return;
        }
        if (chunk["error"] !== undefined && chunk["error"] !== null) {
          yield {
            type: "failed",
            message: JSON.stringify(chunk["error"]),
          };
          return;
        }

        const usageValue = chunk["usage"];
        if (isRecord(usageValue)) {
          usage = normalizeUsage(usageValue);
          this.onUsage?.(usage);
        }

        const choices = chunk["choices"];
        if (!Array.isArray(choices) || choices.length === 0) {
          continue;
        }
        const choice = choices[0];
        if (!isRecord(choice)) {
          continue;
        }

        const reason = choice["finish_reason"];
        if (typeof reason === "string" && reason) {
          finishReason = reason;
        }

        const deltaValue = choice["delta"];
        const delta = isRecord(deltaValue) ? deltaValue : {};

        const contentDelta = delta["content"];
        if (typeof contentDelta === "string" && contentDelta) {
          this.onDelta?.(contentDelta);
          yield { type: "text_delta", delta: contentDelta };
        }

        const reasoningDelta = delta["reasoning_content"];
        if (typeof reasoningDelta === "string" && reasoningDelta) {
          yield { type: "thinking_delta", delta: reasoningDelta };
        }

        const rawCalls = delta["tool_calls"];
        if (!Array.isArray(rawCalls)) {
          continue;
        }
        for (const rawCall of rawCalls) {
          if (!isRecord(rawCall)) {
            continue;
          }
          const wireIndex =
            typeof rawCall["index"] === "number" ? rawCall["index"] : 0;
          let slot = slots.get(wireIndex);
          if (!slot) {
            slot = { callId: "", name: "", argumentsText: "", declared: false };
            slots.set(wireIndex, slot);
          }

          const id = rawCall["id"];
          if (typeof id === "string" && id) {
            slot.callId = id;
          }
          const functionValue = rawCall["function"];
          const functionRecord = isRecord(functionValue)
            ? functionValue
            : {};
          const name = functionRecord["name"];
          if (typeof name === "string" && name) {
            slot.name = name;
          }
          if (!slot.declared && slot.callId && slot.name) {
            slot.declared = true;
            yield {
              type: "tool_call_declared",
              slot: wireIndex,
              callId: slot.callId,
              name: slot.name,
            };
          }

          const argumentsDelta = functionRecord["arguments"];
          if (typeof argumentsDelta === "string" && argumentsDelta) {
            slot.argumentsText += argumentsDelta;
            if (slot.declared) {
              yield {
                type: "tool_call_arguments_delta",
                slot: wireIndex,
                delta: argumentsDelta,
              };
            }
          }
        }
      }
    } catch (error) {
      // 被中止：契约允许静默收尾，内核据 signal 判 aborted。
      if (signal?.aborted) {
        return;
      }
      yield { type: "failed", message: errorMessage(error) };
      return;
    }

    // 流尾：凑齐的工具调用按 wire index 顺序补发权威值。
    // slot 必须沿用 wireIndex 原值、不得重编号——内核靠 slot 号把
    // completed 与此前 declared/arguments_delta 关联，重编号会被当成新调用。
    const orderedSlots = [...slots.entries()].sort(
      ([left], [right]) => left - right,
    );

    for (const [wireIndex, slot] of orderedSlots) {
      // 从未凑齐 id+name 的 slot（坏流）不发明调用：没有名字的调用既无法
      // 执行，也无法在下一轮 wire 上合法配对，丢弃比编造 callId 更安全。
      if (!slot.declared) {
        continue;
      }
      const call: ToolCallRecord = {
        callId: slot.callId,
        name: slot.name,
        argumentsText: slot.argumentsText || "{}",
      };
      yield { type: "tool_call_completed", slot: wireIndex, call };
    }

    yield {
      type: "completed",
      // finish_reason: "tool_calls" 不是截断；只有 length 表示输出被截断。
      stopReason: finishReason === "length" ? "length" : "stop",
      ...(usage === undefined ? {} : { usage }),
    };
  }
}

export function buildChatPayload(
  model: string,
  request: ProjectionRequest,
): Record<string, unknown> {
  const messages: Record<string, unknown>[] = [];

  // 顶层 system 是每轮固定的系统提示；消息数组里的 system 只来自压缩摘要。
  if (request.system.trim()) {
    messages.push({ role: "system", content: request.system });
  }

  for (const message of request.messages) {
    if (message.role === "system") {
      messages.push({ role: "system", content: message.content });
      continue;
    }
    if (message.role === "user") {
      messages.push({ role: "user", content: message.content });
      continue;
    }
    if (message.role === "assistant") {
      // thinking 刻意不回传：DeepSeek 对输入里的 reasoning_content 返回 400。
      if (message.toolCalls.length > 0) {
        messages.push({
          role: "assistant",
          content: message.text || null,
          tool_calls: message.toolCalls.map((call) => ({
            id: call.callId,
            type: "function",
            function: {
              name: call.name,
              arguments: call.argumentsText || "{}",
            },
          })),
        });
      } else {
        messages.push({ role: "assistant", content: message.text });
      }
      continue;
    }
    if (message.role === "tool_result") {
      // v2 的 content 就是给模型看的文本；isError 用前缀标出，不再包一层 JSON。
      messages.push({
        role: "tool",
        tool_call_id: message.callId,
        content: message.isError ? `[error] ${message.content}` : message.content,
      });
    }
  }

  const payload: Record<string, unknown> = { model, messages, stream: true };
  if (request.tools.length > 0) {
    payload["tools"] = request.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
    payload["tool_choice"] = "auto";
  }
  return payload;
}

function normalizeUsage(raw: Record<string, unknown>): Usage {
  const pick = (value: unknown): number | undefined =>
    typeof value === "number" && Number.isFinite(value) ? value : undefined;

  const input =
    pick(raw["prompt_tokens"]) ?? pick(raw["input_tokens"]);
  const output =
    pick(raw["completion_tokens"]) ?? pick(raw["output_tokens"]);
  const total =
    pick(raw["total_tokens"]) ??
    (input !== undefined && output !== undefined
      ? input + output
      : undefined);

  return {
    ...(input === undefined ? {} : { inputTokens: input }),
    ...(output === undefined ? {} : { outputTokens: output }),
    ...(total === undefined ? {} : { totalTokens: total }),
  };
}

/** 默认传输：fetch + 逐行读取 SSE。测试注入假的行生成器即可离线跑。 */
async function* fetchSseLines(
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
): AsyncGenerator<string> {
  // 超时/重试不是这层的职责：要么由调用方组合进 signal，
  // 要么注入自定义 transport。内核与适配器都不擅自重试。
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => "");
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
  }

  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk as Uint8Array, { stream: true });
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex).replace(/\r$/, "");
      buffer = buffer.slice(newlineIndex + 1);
      if (line) {
        yield line;
      }
      newlineIndex = buffer.indexOf("\n");
    }
  }
  const tail = (buffer + decoder.decode()).replace(/\r$/, "");
  if (tail) {
    yield tail;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
