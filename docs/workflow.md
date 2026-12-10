# Workflow

AgentForge is organised around **threads** (conversations with an agent) and **tasks**
(checklist items inside a thread). The sidebar lists projects, and the threads of the
selected project. The content pane shows one of three things:

- **Work overview** (**ALL PROJECTS**): threads that need you, threads running, and every
  task on a board.
- **Project overview** (a project): its checkout (path, remote, base branch, and pull and
  terminal buttons), its threads, and their tasks on a board.
- **Thread view** (a thread): the conversation, diff, shell and tasks. The back arrow
  returns to the overview you came from.

## Threads

### Starting a thread

Click **NEW THREAD** at the top of an overview (or under a project in the sidebar). Choose the project, write the prompt, pick the agent and
where it works:

| Where            | The agent works in…                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- |
| **LOCAL**        | the project checkout itself                                                                                          |
| **NEW WORKTREE** | `<repo>/.agentforge/worktrees/<threadId>` on branch `agent/<threadId>`, from a Git branch, tag, or commit you choose |

The thread's title comes from the first line of the prompt.

### Plan mode

**PLAN MODE** (Claude only) starts a read-only thread in the selected checkout. When the agent
proposes its plan, the plan's units become `plan` tasks and the chat offers a build action for
the current checkout. Local threads can also move to a new worktree when building. **EXIT PLAN MODE** lets the agent edit
without building the plan as proposed.

### Talking to the agent

The **CHAT** tab is the conversation. Messages sent while the agent is mid-turn are queued
and delivered when the turn ends. **STOP** cancels the current turn and drops the queue.

### Moving to a worktree

An idle local thread can **MOVE TO WORKTREE**. The start point defaults to `HEAD`, and you
can choose whether to carry uncommitted changes. AgentForge forks the agent's session
into the new checkout so the conversation continues.

### Status

| Status      | Meaning                                        |
| ----------- | ---------------------------------------------- |
| **Idle**    | No turn running; waiting for you               |
| **Running** | The agent is working on a turn                 |
| **Error**   | The last turn failed; the chat shows the error |

A thread that finished or failed since you last opened it is marked unread. The sidebar
and the Dock badge count threads waiting on you. **RESTART** restarts the agent process and
keeps the conversation.

### Archiving

The archive button in the thread's top bar stops the agent and hides the thread; its
worktree and branch are kept. Restore it from the archive (sidebar footer), or delete it
there for good, which also removes the worktree.

## Tasks

Tasks come from four places, tagged on each card:

- **agent** — the agent called the `agentforge` MCP tools (`create_task`, `update_task`).
- **plan** — the agent's native ACP plan, or a plan-mode proposal.
- **user** — added by you in the **TASKS** tab or with the board's quick add.
- **issue** — imported from GitHub or Linear in the **TASKS** tab.

### The board

The board shows the tasks of every thread in the selected project (or all projects) in
**TODO**, **IN PROGRESS** and **DONE**. Click a card to open its thread.

Dragging a task to **IN PROGRESS** tells the thread's agent to work on it; if the agent is
busy, the request is queued behind the current turn. Dragging to **DONE** or **TODO** only
changes the status.

## Review and ship

The **DIFF** panel shows a worktree thread's branch against its base branch, or a local
thread's uncommitted changes. Select lines to leave comments, then **SUBMIT REVIEW** to send
them all to the agent. **COMMIT** asks the agent to commit its work.

For worktree threads:

- **REBASE** appears when the base branch has moved on. On conflicts, a live agent is asked
  to resolve them; otherwise the rebase is aborted.

Land changes through your usual Git or pull request workflow. Archive the thread when you are finished with it.

## Restarts

Quitting AgentForge stops every agent. A turn that was running is marked interrupted; the
conversation is kept and resumes when you next send a message.
