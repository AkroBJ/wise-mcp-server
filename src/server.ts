/** Server assembly: MCP tools/list and tools/call with the exact behaviour of the Python server. */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { Settings } from "./config.js";
import { ToolError } from "./errors.js";
import { isPlainObject, pydanticToJsonIndent2 } from "./py.js";
import { App, AppOptions, Registrar, RegisteredTool } from "./tools/common.js";
import { registerAll } from "./tools/index.js";
import { tryValidateArguments } from "./validate.js";
import { SERVER_VERSION } from "./version.js";

export const INSTRUCTIONS = `Wise (wise.com) account access. Permissions are scope-gated by the server operator: tools that
are not listed are disabled on purpose and cannot be enabled from the conversation.
Call get_permissions to see the effective policy. Money-moving operations are two-step:
call the prepare_* tool, show the summary to the user, and only after their explicit approval
call the matching execute_* tool with the confirmation_token. Never invent ids: use the list_* tools.
`;

export interface BuiltServer {
  server: Server;
  app: App;
  tools: RegisteredTool[];
  /** Execute a tools/call exactly as the MCP handler does (used by tests). */
  callTool(name: string, args?: Record<string, unknown>): Promise<CallToolResult>;
  listTools(): Record<string, unknown>[];
}

function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

/**
 * Build the MCP server. `enforceScopes: false` exists only for tests that prove the HTTP
 * layer still blocks a tool registered by mistake.
 */
export function buildServer(settings: Settings, opts: AppOptions & { enforceScopes?: boolean } = {}): BuiltServer {
  const app = App.create(settings, opts);
  const reg = new Registrar(app, opts.enforceScopes ?? true);
  registerAll(reg);
  const byName = new Map(reg.tools.map((t) => [t.name, t]));

  const listTools = (): Record<string, unknown>[] =>
    reg.tools.map((t) => ({
      name: t.name,
      title: t.definition.title,
      description: t.definition.description,
      inputSchema: t.definition.inputSchema,
      outputSchema: { additionalProperties: true, title: `${t.name}DictOutput`, type: "object" },
      annotations: t.annotations,
    }));

  const callTool = async (name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> => {
    const tool = byName.get(name);
    if (!tool) return errorResult(`Unknown tool: ${name}`);
    const v = tryValidateArguments(tool.definition.inputSchema, isPlainObject(args) ? args : {});
    if ("text" in v) return errorResult(`Error executing tool ${name}: ${v.text}`);
    let result: unknown;
    try {
      result = await tool.fn(v.value);
    } catch (exc) {
      if (exc instanceof ToolError) return errorResult(`Error executing tool ${name}: ${exc.message}`);
      return errorResult(`Error executing tool ${name}`);
    }
    // The Python server validates the return value against dict[str, Any].
    if (!isPlainObject(result)) return errorResult(`Error executing tool ${name}`);
    return {
      content: [{ type: "text", text: pydanticToJsonIndent2(result) }],
      structuredContent: result as Record<string, unknown>,
      isError: false,
    };
  };

  const server = new Server(
    { name: "wise-mcp", title: "Wise", version: SERVER_VERSION, websiteUrl: "https://github.com/AkroBJ/wise-mcp-server" },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listTools() as never }));
  server.setRequestHandler(CallToolRequestSchema, async (req) =>
    callTool(req.params.name, (req.params.arguments ?? {}) as Record<string, unknown>),
  );
  return { server, app, tools: reg.tools, callTool, listTools };
}
