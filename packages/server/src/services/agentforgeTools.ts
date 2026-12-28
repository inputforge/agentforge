import { fromMcpServer } from "@agentclientprotocol/sdk/experimental/mcp-server";
import { McpServer } from "@modelcontextprotocol/server";

import type { Thread } from "@agentforge/common/types";
import { registerArtifactTools } from "./artifactTools.ts";
import { registerProjectDocTools } from "./projectDocTools.ts";
import { registerSystemControlTools, type SystemControl } from "./systemControlTools.ts";
import { registerTaskTools } from "./taskTools.ts";
import { registerThreadTools } from "./threadTools.ts";
import type { ThreadService } from "./ThreadService.ts";
import type { AgentTools } from "./ThreadSessionManager.ts";

const SERVER_NAME = "agentforge";

/** The `agentforge` tools for one thread's agent, served over MCP-over-ACP. */
export function createAgentforgeTools(
  thread: Thread,
  threads: ThreadService,
  control: SystemControl,
): AgentTools {
  const adapter = fromMcpServer(() => {
    const server = new McpServer({ name: SERVER_NAME, version: "1.0.0" });
    // The system chat has no project to keep documents or tasks in; it runs AgentForge instead.
    if (thread.projectId === null) {
      registerSystemControlTools(server, thread.id, control);
    } else {
      registerProjectDocTools(server, thread.id);
      registerArtifactTools(server, thread.id);
      registerTaskTools(server, thread.id);
    }
    registerThreadTools(server, thread.id, threads);
    return server;
  });
  return { close: () => adapter.close(), handler: adapter.handler, name: SERVER_NAME };
}
