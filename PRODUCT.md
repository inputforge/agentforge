# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Rendered in an Electron desktop shell (macOS first; Windows packaging exists, Linux is gated out). The renderer is React in a sandboxed window with no Node access.

## Users

A developer who runs several AI coding agents at once across many repositories and needs to steer, review and unblock them from one desktop window.

## Product Purpose

AgentForge runs AI coding agents as conversations (threads) across all of the user's repositories (projects), and tracks their work as tasks. Success means the user always knows which threads need them, can read what an agent wrote and decide quickly, and can hand work to agents without babysitting terminals.

## Positioning

- Agent-agnostic: Claude Code, Codex, Antigravity, or any agent speaking ACP. The user brings their own agent CLIs; AgentForge does not ship them.
- Threads run in the project checkout or in their own git worktree, and a local thread can move to a worktree later with its conversation and uncommitted changes.
- Tasks are tracked across every project; agents can hand the human tasks, and moving an agent task to in progress prompts its agent.
- A system chat orchestrates work across projects by spawning worker threads.
- One client talks to a local server and any number of paired remote servers.

## Operating Context

AgentForge runs alongside the user's editor, terminal, git and pull request workflow. The main surfaces are project navigation, Home (the work queue across projects with the system chat), project overview (initiatives, milestones and coordinator chat), and the thread view (chat with panels for subagents, artifacts, diffs, shell, tasks and initiatives). Project navigation and right-hand panels split the workspace by default and automatically float over it in small windows. Settings → Appearance controls each side independently in wider windows. The bottom split stays docked. Threads waiting on the user are counted on the Dock badge and raise OS notifications.

## Capabilities and Constraints

- Terminology: project, thread (local or worktree), task (todo / in progress / done; from user, agent, plan or issue; assigned to agent or user), initiative, system chat, server, paired device.
- GitHub/Linear issues are imported only as tasks; there are no tickets.
- Plan-mode threads are Claude-only and read-only.
- The renderer touches no Node API; desktop-only capabilities (folder pickers, notifications, badge) live in the Electron main process.

## Brand Commitments

Name: AgentForge. The visual language is recorded in DESIGN.md and enforced in part by `scripts/check-design.ts`.

## Evidence on Hand

Product docs in `README.md` and `docs/` (quickstart, workflow, agents, configuration, `docs/design/fleet-orchestration.md`). No testimonials, metrics or press; do not fabricate any.

## Product Principles

1. The user directs; agents do the work. Surfaces exist to show what needs a decision and make that decision fast.
2. Attention is the scarce resource: unread or errored threads and user tasks are what the UI surfaces first.
3. Bring your own agents and repos: never assume one repo, one agent or one server.
4. Native desktop tool, not a web app in a frame.
