import type { AcpToolCall } from "../types";

export type ToolCallState = "running" | "failed" | "done";

export interface ToolCallLabel {
  /** What the tool did, as a reader says it: "Create task", "Read src/app.ts". */
  action: string;
  /** The MCP server it belongs to, unless it is AgentForge's own. */
  server: string | null;
  /** The MCP tool's own name (`create_task`); null for an agent's built-in tool. */
  tool: string | null;
}

const MCP_TITLE = /^mcp__(.+?)__(.+)$/;
const OWN_SERVER = "agentforge";
// Connector servers are namespaced by where they come from; the reader only needs the name.
const SERVER_PREFIX = /^(claude_ai|plugin)_/;

function words(identifier: string): string {
  return identifier.replace(/[_-]+/g, " ").trim();
}

function sentence(identifier: string): string {
  const text = words(identifier).toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Agents title an MCP call with its raw `mcp__<server>__<tool>` name. */
export function toolCallLabel(title: string): ToolCallLabel {
  const mcp = MCP_TITLE.exec(title);
  if (!mcp) {
    return { action: title, server: null, tool: null };
  }
  const [, server, tool] = mcp;
  return {
    action: sentence(tool),
    server: server === OWN_SERVER ? null : words(server.replace(SERVER_PREFIX, "")),
    tool,
  };
}

export function toolCallState(call: AcpToolCall): ToolCallState {
  switch (call.status) {
    case "pending":
    case "in_progress": {
      return "running";
    }
    case "failed": {
      return "failed";
    }
    default: {
      return "done";
    }
  }
}
