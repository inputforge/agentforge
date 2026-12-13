# Configuration

## Projects

AgentForge manages any number of git repositories ("projects"). Add one with **+** in the
**PROJECTS** sidebar; picking any folder inside a repo adds the repo root. Each project
keeps its own base branch, and its worktree threads live under
`<repo>/.agentforge/worktrees/`.

Select a project to scope the board and archive to it, or **ALL PROJECTS** to see
every task together (each card is tagged with its project). Removing a project stops its
agents, removes its worktrees and forgets its threads and tasks; the repository itself is
not touched.

Open **Settings** from the sidebar. **Agents** shows executable paths for the selected
server. Settings also manages shared GitHub and Linear credentials and issue import
defaults. In **Project settings**, pick a repository to change its display name, default
base branch, or issue import overrides. Use **Use inherited values** to reset an override.

## Environment variables

| Variable                          | Default     | Description                                                                                                                     |
| --------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTFORGE_DEV`                  | unset       | Load the renderer from the Vite dev server instead of `app://`                                                                  |
| `CLAUDE_CODE_EXECUTABLE`          | PATH lookup | Path to the `claude` binary                                                                                                     |
| `CODEX_ACP_PATH`                  | PATH lookup | Path to the `codex-acp` binary                                                                                                  |
| `ANTIGRAVITY_PATH`                | PATH lookup | Absolute path to the `agy` binary                                                                                               |
| `AGENTFORGE_IDLE_COMPACT_MINUTES` | `4`         | Minutes from prompt dispatch to target background compaction. Accepts `0` through `4`, including fractions. Set `0` to disable. |
| `LOG_LEVEL`                       | `info`      | Backend log level                                                                                                               |
| `LOG_FORMAT`                      | pretty      | Set to `json` for structured logs                                                                                               |

## Data storage

AgentForge stores all state (projects, threads and their conversations, tasks, diff
comments, integration config) in one SQLite database, `agentforge.db`, under Electron's
`userData` directory (`~/Library/Application Support/AgentForge` on macOS). The file is
created on first run.

On startup the backend creates the SQLite file if needed and runs migrations defined in
`packages/server/src/db/migrations/`. Migrations are idempotent TypeScript functions tracked in a
`_migrations` table and applied in a transaction, so a failed or re-run migration is safe.

## Agents and tasks

Agents speak **ACP** (Agent Client Protocol) over ndJSON stdio: Claude Code through the
bundled `claude-agent-acp` adapter, Codex through `codex-acp`, Antigravity through `agy acp`,
and custom agents through the command you give. AgentForge serves the `agentforge` MCP
server to agents that advertise MCP-over-ACP support, with task tools scoped to the thread and tools to list, read,
start, message, wait on and interrupt other threads. An agent that also sends ACP `plan` updates gets those mirrored as tasks. There is
nothing to configure.

While AgentForge is open, a live thread whose adapter advertises `/compact` can run that
command once after a successful turn. The timer targets four minutes from prompt dispatch
to allow for a five-minute provider cache. AgentForge waits for the turn to finish and
skips the attempt if more than four and a half minutes have elapsed, including after
system sleep. Actual cache reuse depends on the provider. Prompts that arrive during
compaction run afterward. Dormant and archived threads stay closed.
