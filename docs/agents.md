# Agents

AgentForge has built-in support for Claude Code, Codex, and Antigravity. Other ACP agents can run as custom commands.

## Built-in agents

Every agent speaks **ACP** (Agent Client Protocol) as a child process over stdio.

### Claude (claude-code)

Runs [Claude Code](https://docs.anthropic.com/en/docs/claude-code) through the bundled
`claude-agent-acp` adapter. Tool permissions are approved automatically, except in plan
mode, where only read-only work is allowed. Claude is the only agent with plan mode.

**Requirements:** `claude` on your PATH (or `CLAUDE_CODE_EXECUTABLE`), signed in.

### Codex (codex)

Runs OpenAI Codex through [`codex-acp`](https://github.com/zed-industries/codex-acp).

**Requirements:** `codex-acp` on your PATH (or `CODEX_ACP_PATH`), signed in.

### Antigravity (antigravity)

Runs Google Antigravity through its [native ACP server](https://antigravity.google/docs/cli/acp/).
Select **Antigravity** in the new-thread composer to use the models and settings offered by your CLI.

Install Antigravity CLI 1.5.0 or later on the machine hosting the project, then run `agy acp --help`
to verify ACP support and `agy acp --login` to sign in. AgentForge uses `agy` from the server's
PATH or the absolute executable path in `ANTIGRAVITY_PATH`. Check **Settings → Agents** for the
resolved path. Standard threads use AgentForge's automatic tool approval policy.

### Custom

Any command that starts an ACP agent, e.g. `gemini --experimental-acp`. It runs in the
thread's directory with your login shell's PATH.

## AgentForge tools

Agents that advertise MCP over ACP receive the `agentforge` tool server. In these sessions Claude
Code's native delegation tools are disabled so AgentForge can track the children. A provider
without this capability can chat, but cannot call the AgentForge tools.

### Delegate from a thread

- `orchestrator_capabilities` reports providers and available model choices. Use a returned model
  ID with `spawn_agent`. A custom provider reuses a custom thread's configured command.
- `spawn_agent` accepts `kind: "worker"` for implementation and `kind: "scout"` for read-only
  research in Claude plan mode. A worker defaults to the parent's provider and project. A
  persistent worker can start idle by omitting the prompt. Its first assignment can then arrive
  through `send_message`.
- `lifetime: "persistent"` creates a reusable thread. The default checkout is a new worktree or,
  before a first commit, the local checkout. `lifetime: "disposable"` requires a prompt and uses
  the parent's checkout for one assignment. Disposable agents cannot spawn children.
- `list_delegations` lists the caller's children, lifetimes, outcomes and published outputs.
  Pass `activeOnly` to see pending assignments. The initial assignment reports completion,
  failure or cancellation to the live parent once. A follow-up in a persistent thread does
  not repeat that notification.
- `close_agent` takes `threadId`. Only the spawning parent can close a local child. Repeating the
  request is safe. An active assignment is cancelled. Persistent children move to the archive
  and disposable children remain closed. Published revisions remain accessible.

For example, the parent can call `spawn_agent` with

```json
{
  "kind": "worker",
  "lifetime": "disposable",
  "title": "Report writer",
  "prompt": "Write reports/summary.md and publish it with publish_artifact."
}
```

### Collaborate

Use `list_threads`, `search_threads` and `read_thread` to find context. `send_message` starts
an idle receiver or steers a running turn when the provider supports it. If steering fails,
retry when the receiver is idle. `interrupt_thread` cancels the current turn.

`wait_for_threads` returns status and replies, including already closed children. With an MCP
progress token it reports progress every 30 seconds and can wait up to an hour, with a default
of 10 minutes. Silent waits are capped at 120 seconds. If `finished` is false, wait again for
the busy threads or rely on automatic completion. Plan-mode threads can read and wait.

### Share outputs

- `publish_artifact` snapshots one checkout-relative file into the project. `list_artifacts`
  returns the latest file revisions and can filter by author thread. `read_artifact` takes
  `id` and optionally `revision`. Pass the returned `nextOffset` as `offset` to continue
  reading long text. Binary files return metadata.
- `list_docs`, `read_doc`, `create_doc` and `update_doc` work with shared project Markdown.
  Pass the current revision to update a document. Use a specific revision to recover an
  earlier result. Plan-mode agents can read files and documents.
- `list_tasks`, `create_task`, `create_user_task` and `update_task` manage the thread's checklist.
  Initiative coordinators also have a `verifier` role for checking a worker's commit and can
  inspect handoffs with `list_initiative_activity`.

## Writing good prompts

The thread's first message is the agent's task prompt. A few tips:

- **Be specific.** "Add pagination to the `/api/posts` endpoint, max 20 items per page, cursor-based" works better than "add pagination".
- **Name the files** you want changed if you know them — agents work faster when they don't have to search.
- **Specify constraints** up front — test requirements, style rules, APIs that must not change.
- **One thread, one concern.** Agents lose coherence when asked to do several unrelated things at once.

## How worktrees work

A worktree thread gets an isolated git worktree — a full working copy of the repository on
its own branch (`agent/<threadId>`). Its changes are separate from your checkout and from
other threads, so several agents can work on the same repository in parallel. Archiving keeps the worktree. Deleting the thread removes it.

Local threads work directly in your checkout. Use them for quick changes or investigation,
and **MOVE TO WORKTREE** if the work grows.
