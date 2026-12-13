import { client, McpOverAcpProvider, methods } from "@agentclientprotocol/sdk/unstable";
import type {
  CancelNotification,
  ClientConnection,
  ForkSessionRequest,
  InitializeRequest,
  LoadSessionRequest,
  McpServerRegistration,
  NewSessionRequest,
  PromptRequest,
  RequestPermissionRequest,
  RequestPermissionResponse,
  ResumeSessionRequest,
  SessionNotification,
  SessionOptionsRequest,
  SetSessionConfigOptionRequest,
  SetSessionModeRequest,
  Stream,
} from "@agentclientprotocol/sdk/unstable";
import type { McpRequestHandler } from "@agentclientprotocol/sdk/unstable";

/**
 * The ACP steering extension (claude-agent-acp advertises it as
 * `InitializeResponse._meta.steering.supported`): a message injected into the running turn
 * instead of a prompt queued behind it. With `promptRequired` an idle session hands the
 * message back rather than starting a turn the client did not ask for.
 */
const STEER_METHOD = "_session/steering";

export interface SteerRequest {
  sessionId: string;
  prompt: PromptRequest["prompt"];
}

export interface SteerResponse {
  outcome: "injected" | "promptRequired";
}

export interface AcpClientHandlers {
  requestPermission(params: RequestPermissionRequest): Promise<RequestPermissionResponse>;
  sessionUpdate(params: SessionNotification): Promise<void>;
}

/**
 * One provider for the whole app: it dispatches `mcp/message` requests by server id, and
 * every connection registers its own servers on it.
 */
const mcpProvider = new McpOverAcpProvider();

/**
 * Thin promise-style facade over the SDK's app-based client API, so callers keep one
 * method per ACP request instead of threading method-name constants everywhere.
 *
 * Built on the `unstable` entry point because MCP-over-ACP (`mcp/message`, `type: "acp"`
 * servers) and `session/fork` live there.
 */
export class AcpConnection {
  private readonly connection: ClientConnection;

  constructor(stream: Stream, handlers: AcpClientHandlers) {
    this.connection = client({ name: "agentforge" })
      .onRequest(methods.client.session.requestPermission, ({ params }) =>
        handlers.requestPermission(params),
      )
      .onNotification(methods.client.session.update, ({ params }) => handlers.sessionUpdate(params))
      .onRequest(methods.client.mcp.message, mcpProvider.handleRequest)
      .connect(stream);
  }

  /** Serve an MCP server to this agent. Publish the declaration only after this returns. */
  registerMcpServer(name: string, handler: McpRequestHandler): McpServerRegistration {
    return mcpProvider.registerServer(this.connection.agent, { handler, name });
  }

  initialize(params: InitializeRequest) {
    return this.connection.agent.request(methods.agent.initialize, params);
  }

  newSession(params: NewSessionRequest) {
    return this.connection.agent.request(methods.agent.session.new, params);
  }

  loadSession(params: LoadSessionRequest) {
    return this.connection.agent.request(methods.agent.session.load, params);
  }

  resumeSession(params: ResumeSessionRequest) {
    return this.connection.agent.request(methods.agent.session.resume, params);
  }

  forkSession(params: ForkSessionRequest) {
    return this.connection.agent.request(methods.agent.session.fork, params);
  }

  setSessionMode(params: SetSessionModeRequest) {
    return this.connection.agent.request(methods.agent.session.setMode, params);
  }

  sessionOptions(params: SessionOptionsRequest) {
    return this.connection.agent.request(methods.agent.session.options, params);
  }

  setSessionConfigOption(params: SetSessionConfigOptionRequest) {
    return this.connection.agent.request(methods.agent.session.setConfigOption, params);
  }

  prompt(params: PromptRequest) {
    return this.connection.agent.request(methods.agent.session.prompt, params);
  }

  steer(params: SteerRequest) {
    return this.connection.agent.request<SteerResponse>(STEER_METHOD, {
      ...params,
      _meta: { steering: { idleBehavior: "promptRequired" } },
    });
  }

  cancel(params: CancelNotification) {
    return this.connection.agent.notify(methods.agent.session.cancel, params);
  }
}
