import type {
  AgentEvent,
  ModelStreamAdapter,
  ProjectionRequest,
  StreamEvent,
  Tool,
  ToolOutput,
} from "../../src/core-v2/index.js";

/** 脚本：一串语义事件 / 一个错误 / 一个拿到 signal 的自定义生成器。 */
export type Script =
  | readonly StreamEvent[]
  | Error
  | ((signal?: AbortSignal) => AsyncIterable<StreamEvent>);

export class ScriptedStreamAdapter implements ModelStreamAdapter {
  readonly requests: ProjectionRequest[] = [];
  private readonly scripts: Script[];

  constructor(scripts: readonly Script[]) {
    this.scripts = [...scripts];
  }

  async *stream(
    request: ProjectionRequest,
    signal?: AbortSignal,
  ): AsyncIterable<StreamEvent> {
    this.requests.push(structuredClone(request));
    const script = this.scripts.shift();
    if (script === undefined) {
      throw new Error("ScriptedStreamAdapter: 没有更多脚本");
    }
    if (typeof script === "function") {
      yield* script(signal);
      return;
    }
    if (script instanceof Error) {
      throw script;
    }
    yield* script;
  }
}

export function collectStreamEvents(
  iterable: AsyncIterable<StreamEvent>,
): Promise<StreamEvent[]> {
  return (async () => {
    const events: StreamEvent[] = [];
    for await (const event of iterable) {
      events.push(event);
    }
    return events;
  })();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function makeTool(
  name: string,
  overrides: Partial<Tool> & { run?: (args: Record<string, unknown>) => ToolOutput | Promise<ToolOutput> } = {},
): Tool {
  const { run, ...rest } = overrides;
  return {
    name,
    description: `${name} 工具`,
    parameters: {},
    execute: async (args) =>
      run
        ? await run(args)
        : { content: `${name} ok: ${JSON.stringify(args)}`, details: { args } },
    ...rest,
  };
}

export function toolResultEvents(events: readonly AgentEvent[]): AgentEvent[] {
  return events.filter((event) => event.type === "tool_result_recorded");
}
