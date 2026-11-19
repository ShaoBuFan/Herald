import type { ToolDeclaration } from "./projection.js";

export type JsonObject = { [key: string]: unknown };

/**
 * 批次内单个工具的执行方式。任一工具标记 sequential，整批串行
 * （Pi 的语义：写类工具不能和邻居并发）。
 */
export type ToolExecutionMode = "parallel" | "sequential";

/**
 * 工具输出的三分结构（对应待决清单 0010 的「结构」问）：
 * - content：给模型看的文本，会进入下一轮上下文；
 * - details：给 UI/日志看的结构化数据，不进模型上下文；
 * - isError：不抛错的失败标记——失败也是数据，不是控制流。
 */
export interface ToolOutput {
  content: string;
  details?: unknown;
  isError?: boolean;
  /** 整批全部如此时，本轮结束后停止，不再发起下一次请求。 */
  terminate?: boolean;
}

export interface ToolContext {
  signal?: AbortSignal;
}

export interface Tool {
  name: string;
  description: string;
  /** JSON Schema。v2 内核不做 schema 校验（工具自校验）——参考件刻意收窄。 */
  parameters: JsonObject;
  executionMode?: ToolExecutionMode;
  execute(
    args: Record<string, unknown>,
    context?: ToolContext,
  ): Promise<ToolOutput> | ToolOutput;
}

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  constructor(tools: readonly Tool[] = []) {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  register(tool: Tool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`tool already registered: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
  }

  unregister(name: string): void {
    this.tools.delete(name);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  list(): readonly Tool[] {
    return [...this.tools.values()];
  }

  /** 当前注册表对应的声明集，供投影与 loadout 记账使用。 */
  declarations(): ToolDeclaration[] {
    return this.list().map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }));
  }
}
