# AgentForge

Run Claude Code, Codex, Antigravity or a custom ACP agent in project threads.
Delegate work to persistent or disposable subagents and collect their files and documents.

## Getting started

```bash
npm install
npm run dev
```

Open **Add project** and choose a checkout or an empty folder. The [quickstart](./docs/quickstart.md)
walks through a first thread, two subagents and their published results.

### Prerequisites

- [Node.js](https://nodejs.org/) 24 or later, including npm
- `git`
- At least one agent CLI on your `PATH` — AgentForge does not ship them:
  - **Claude Code** → `claude`
  - **Codex** → `codex-acp` (`npm install -g @zed-industries/codex-acp`)
  - **Antigravity** → [Antigravity CLI](https://antigravity.google/docs/cli/acp/) 1.5.0+ (`agy acp`)

## Usage

1. **Add a project.** Select a Git checkout or confirm **Initialize Git** in a new local folder.
   You can work locally before the first commit.
2. **Start a thread.** Choose an agent and model and write a prompt. Work in the project
   checkout or isolate changes in a new worktree. Claude's plan mode supports read-only research.
3. **Delegate in chat.** Ask an agent that supports MCP over ACP to spawn a worker. Inspect
   its run in **Subagents**. Persistent workers stay available for follow-ups until closed.
   Disposable workers share the parent's checkout and close automatically after one result.
4. **Collect results.** Open **Artifacts** for saved files and documents. Expand a completion
   message to read the exact version the worker returned.
5. **Review and ship.** Use **Diff** and **Shell** alongside the conversation. Commit and land
   changes through your usual Git or pull request workflow. Archive threads when finished.

See the [workflow guide](./docs/workflow.md) and [agent tools](./docs/agents.md#agentforge-tools).

## Commands

```bash
npm run dev           # Vite dev server + Electron
npm run dev:frontend  # renderer only (Vite on :5173)
npm run typecheck     # type-check all workspaces
npm test              # backend tests (vitest on Node)
npm run test:classic  # build and run an isolated Electron workflow with scripted ACP agents
npm run test:electron # protocol tests under Electron's Node
npm run check         # format + lint + design checks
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
| Backend   | Standalone Node server, spawned locally by Electron  |
| Database  | SQLite (`node:sqlite`)                               |
| Frontend  | React, Zustand, Tailwind CSS v4                      |
| Terminal  | xterm.js + node-pty                                  |
| Agents    | ACP (Agent Client Protocol), tools via MCP over ACP  |
