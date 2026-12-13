# Quickstart

Get AgentForge running in under five minutes.

## Prerequisites

- [Node.js](https://nodejs.org/) 24 or later, including npm
- `git`
- A git repository you want agents to work on
- **At least one agent CLI, installed by you and on your `PATH`.** AgentForge does not
  ship them — each is a ~200MB per-architecture native binary, so you install them the
  same way you install any other CLI:
  - **Claude Code** → provides `claude`.
    See [the install docs](https://docs.anthropic.com/en/docs/claude-code).
  - **Codex** → provides `codex-acp`, the ACP adapter (not the plain `codex` CLI):
    `npm install -g @zed-industries/codex-acp`
  - **Antigravity** → provides `agy acp` in [Antigravity CLI](https://antigravity.google/docs/cli/acp/) 1.5.0 and later. Sign in with `agy acp --login`.
  - **Custom** — any CLI that speaks ACP; you supply the command.

Check the executable in **Settings → Agents** or run `command -v` with the binary name.

## Install and run

```bash
git clone https://github.com/your-org/agentforge
cd agentforge
npm install
npm run dev
```

An AgentForge window opens.

## Add a project

Click **ADD PROJECT** (or **+** in the **PROJECTS** sidebar) and pick the git repository
agents should work in. Add more repositories the same way. Selecting a project scopes the
board and the sidebar's thread list to it; **ALL PROJECTS** shows everything. Hover a
project for **pull** and **terminal** actions on its checkout.

## Start a thread

Click **NEW THREAD** at the top of the board (or under the project in the sidebar):

- **Prompt** — what the agent should do. Write it the way you'd brief a developer.
- **Agent** — **Claude Code**, **Codex**, **Antigravity**, or **Custom ACP**.
- **Where** — **LOCAL** works in the project checkout; **NEW WORKTREE** gives the thread its
  own branch (`agent/<threadId>`) under `<repo>/.agentforge/worktrees/`.
- **Plan mode** (Claude only) — read-only research; the agent's plan becomes tasks.

The thread opens in the content pane and the agent starts on your prompt.

## Work with tasks

The board shows the tasks of every visible thread. The agent adds and updates tasks
itself; you can add your own from the thread's **TASKS** tab or import GitHub/Linear
issues there. Drag a task to **IN PROGRESS** to have its agent pick it up.

## Review and ship

Open the thread's **DIFF** panel to review changes and leave line comments, then **SUBMIT
REVIEW** to send them to the agent. Use your usual Git or pull request workflow to land the changes. Archive the thread when you are finished with it.

That's the full loop. For more detail, see the [Workflow guide](./workflow.md).
