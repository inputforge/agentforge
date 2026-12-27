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

AgentForge exposes the `agentforge` MCP server to agents that support MCP over ACP.
Agents can use the tools directly from their turns.

- **Tasks** — `list_tasks`, `create_task`, `update_task`, scoped to the thread, keep the
  board current.
- **Project docs** — `list_docs`, `read_doc`, `create_doc`, and `update_doc` work with the
  same Markdown documents you can open from **DOCS** in the project overview. Updates
  require the revision returned by `read_doc`. Plan-mode threads can list and read docs.
- **Other threads** — `list_threads`, `read_thread`, `spawn_agent`, `send_message`,
  `wait_for_threads` and `interrupt_thread`. An agent that wants help starts a new thread
  instead of a hidden subagent, so the helper appears on the board with its own chat,
  diff and shell. Messages name the sender and start an idle receiver or steer its
  active turn. If the receiver cannot accept steering, the tool returns an error.
  `wait_for_threads` returns the threads' status and latest replies. When the client
  supplies an MCP progress token, it gets updates every 30 seconds and can wait up to
  an hour (10 minutes by default). Without a token, each call waits at most 120 seconds.
  If `finished` is false, call again for the threads still marked `busy`.
  Plan-mode threads can read and wait on other threads, but not start or message them.
- **Delegation** — `spawn_agent` supports `worker` for implementation, `scout` for
  read-only research, and `verifier` for checking a worker’s commit in its existing checkout.
  The coordinator can collect results with `wait_for_threads` or `read_thread`.
- **Handoffs** — Call `list_initiative_activity` with `pendingForMe: true` to see
  unacknowledged handoffs addressed to the calling thread.

For Claude Code these replace its built-in subagent tools (`Agent`, `SendMessage` and the
rest), which AgentForge turns off for its sessions.

## Writing good prompts

The thread's first message is the agent's task prompt. A few tips:

- **Be specific.** "Add pagination to the `/api/posts` endpoint, max 20 items per page, cursor-based" works better than "add pagination".
- **Name the files** you want changed if you know them — agents work faster when they don't have to search.
- **Specify constraints** up front — test requirements, style rules, APIs that must not change.
- **One thread, one concern.** Agents lose coherence when asked to do several unrelated things at once.

## How worktrees work

A worktree thread gets an isolated git worktree — a full working copy of the repository on
its own branch (`agent/<threadId>`). Its changes are separate from your checkout and from
other threads, so several agents can work on the same repository in parallel. Deleting a
thread removes its worktree; merging archives it.

Local threads work directly in your checkout. Use them for quick changes or investigation,
and **MOVE TO WORKTREE** if the work grows.
