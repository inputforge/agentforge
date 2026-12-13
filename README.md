# AgentForge

Run AI coding agents (Claude Code, Codex, Antigravity, or any ACP agent) as conversations — **threads** —
across all your repositories, and track their work as **tasks** on one board.

## Getting started

```bash
npm install
npm run dev
```

An AgentForge window opens. Add a repository from the **PROJECTS** sidebar.

### Prerequisites

- [Node.js](https://nodejs.org/) 24 or later, including npm
- `git`
- At least one agent CLI on your `PATH` — AgentForge does not ship them:
  - **Claude Code** → `claude`
  - **Codex** → `codex-acp` (`npm install -g @zed-industries/codex-acp`)
  - **Antigravity** → [Antigravity CLI](https://antigravity.google/docs/cli/acp/) 1.5.0+ (`agy acp`)

## Concepts

- **Project** — a git repository. Select one in the sidebar, or **ALL PROJECTS**.
- **Thread** — a chat with an agent in one project. It runs either **local** (in the
  project checkout) or in a **new worktree** on its own branch. A local thread can be moved
  to a worktree later; its conversation and uncommitted changes go with it.
- **Task** — a checklist item inside a thread. Tasks come from the agent (via the
  `agentforge` MCP tools or its native plan), from you, or from imported GitHub/Linear issues.

## Usage

1. **Start a thread.** Click **NEW THREAD**, write a prompt, pick the agent and where it
   works. Check **PLAN MODE** (Claude) for a read-only thread whose plan becomes tasks.
2. **Follow the work.** **ALL PROJECTS** opens the work overview: threads that need you,
   threads running, and every task. Selecting a project opens its overview: checkout
   details (pull, terminal), its threads, and their tasks. Tasks sit in **TODO**,
   **IN PROGRESS** or **DONE**. Dragging a task to **IN PROGRESS** tells its agent to work on
   it (queued if the agent is busy); dragging to **DONE** just marks it done.
3. **Open a thread.** Click a task, a thread row, or a thread in the sidebar. It fills the
   content pane with its chat. **DIFF** (comment on lines and submit a review to the agent),
   **SHELL** and **TASKS** open as panels in a split to the right of the chat or below it;
   move a panel between splits from its tab bar and drag the divider to resize. The layout
   is remembered.
4. **Ship it.** Review and commit the work, then use your usual Git or pull request workflow.
   Archive the thread when you are finished with it.

Threads waiting on you (finished or failed since you last looked) are highlighted and
counted on the Dock badge.

## Commands

```bash
npm run dev           # Vite dev server + Electron
npm run dev:frontend  # renderer only (Vite on :5173)
npm run typecheck     # type-check all four projects
npm test              # backend tests (vitest on Node)
npm run check         # format + lint
npm run build         # production build
npm run package:dir   # unsigned .app for local testing
```

## Configuration

| Environment variable     | Default     | Purpose                           |
| ------------------------ | ----------- | --------------------------------- |
| `CLAUDE_CODE_EXECUTABLE` | PATH lookup | Path to the `claude` binary       |
| `CODEX_ACP_PATH`         | PATH lookup | Path to the `codex-acp` binary    |
| `ANTIGRAVITY_PATH`       | PATH lookup | Absolute path to the `agy` binary |
| `LOG_LEVEL`              | `info`      | Backend log level                 |

## Stack

|           |                                                      |
| --------- | ---------------------------------------------------- |
| Shell     | Electron 43 (renderer over a custom `app://` scheme) |
| Transport | Electron IPC — no HTTP server, no WebSocket          |
| Backend   | TypeScript in Electron's main process                |
| Database  | SQLite (`node:sqlite`)                               |
| Frontend  | React, Zustand, Tailwind CSS v4                      |
| Terminal  | xterm.js + node-pty                                  |
| Agents    | ACP (Agent Client Protocol), tasks via MCP-over-ACP  |
