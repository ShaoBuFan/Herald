import { InvalidModelResponseError } from "../core/errors.js";
import { parseResponse } from "../app/adapters/mattermost-protocol.js";

/**
 * 伪 Mattermost API 与它的监视器共用的类型与解析。
 *
 * WireMessage 与真实插件契约一致：MattermostModel 发出的请求体
 * 就是这个数组的 JSON（见 mattermost-model.ts 的 wireMessages）。
 */
export interface WireMessage {
  role: string;
  content: string;
}

/** 伪 API 每轮对话在监视器里的一条记录。 */
export interface ParsedRecord {
  ok: boolean;
  kind?: "final" | "tool_calls";
  thought?: string;
  final?: string | null;
  calls?: Array<{ id?: string; tool: string; args: unknown }>;
  recovered?: boolean;
  /** recovered 为 true 时的具体触发点（与解析器的三个触发源一一对应）。 */
  recoveredReasons?: string[];
  errorCode?: string;
  errorMessage?: string;
}

export interface InspectorRecord {
  id: number;
  timestamp: number;
  durationMs: number;
  route: string;
  messages: WireMessage[];
  respMessage: string | null;
  usage: Record<string, unknown> | null;
  parsed: ParsedRecord;
  /** 伪 API → DeepSeek 这一段的失败原因；null 表示成功拿到回复。 */
  error: string | null;
}

/**
 * 逐项指出「自愈」的具体触发点，与 parseResponse 的三个触发源一一对应
 * （final 轮只有闭合标签一种；正文里的 ``` 是正常 Markdown，不算）。
 */
function recoveredReasons(
  kind: "final" | "tool_calls" | undefined,
  text: string,
): string[] {
  const reasons: string[] = [];
  const normalized = text.replace(/\r\n/g, "\n");

  if (kind === "final") {
    if (/<\/final>\s*$/i.test(normalized)) {
      reasons.push("终答结尾写了 </final> 闭合标签（协议要求不写）");
    }
    return reasons;
  }

  if (kind === "tool_calls") {
    // 取 <action> 标记行之后的 payload，按解析器同序核对：先闭合标签，再围栏。
    const lines = normalized.split("\n");
    let payload: string | null = null;
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? "";
      const marker = /^[ \t]*<[ \t]*action[ \t]*>(.*)$/i.exec(line);
      if (marker) {
        const inline = (marker[1] ?? "").trim();
        const rest = lines.slice(index + 1);
        payload = (inline ? [inline, ...rest] : rest).join("\n");
        break;
      }
    }
    if (payload !== null) {
      let body = payload.trimEnd();
      if (/<\/action>$/i.test(body)) {
        reasons.push("动作 JSON 结尾写了 </action> 闭合标签（协议要求不写）");
        body = body.slice(0, -"</action>".length).trimEnd();
      }
      if (body.trim().startsWith("```")) {
        reasons.push("动作 JSON 加了 Markdown 代码围栏（协议要求裸 JSON）");
      }
      if (/"arguments"\s*:/.test(body)) {
        reasons.push("调用字段用了 arguments 别名（协议要求 args）");
      }
    }
  }

  return reasons;
}

/**
 * 服务端预解析模型回复（复用 MattermostModel 同一款解析器）：
 * 页面据此直接标注「这轮合规 / 违规码是什么 / 是否自愈」——
 * 调试文本协议时最需要的就是这个结论。
 */
export function buildParsed(text: string): ParsedRecord {
  try {
    const parsed = parseResponse(text);
    return {
      ok: true,
      kind: parsed.kind,
      thought: parsed.thought,
      final: parsed.final,
      calls: parsed.toolCalls.map((call) => ({
        id: call.id,
        tool: call.name,
        args: call.arguments,
      })),
      recovered: parsed.recovered,
      recoveredReasons: recoveredReasons(parsed.kind, text),
    };
  } catch (error) {
    return {
      ok: false,
      errorCode:
        error instanceof InvalidModelResponseError
          ? error.code
          : undefined,
      errorMessage:
        error instanceof Error ? error.message : String(error),
    };
  }
}
