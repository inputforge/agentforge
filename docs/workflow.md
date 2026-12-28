# Workflow

The sidebar lists your projects together. **Fleet** at the top opens
the overview across projects and counts the threads waiting on you, running and failed.
A local project works without pairing another machine. When several machines are connected,
a thread’s metadata identifies its machine.

## Navigate the workspace

- Choose a project name to open its overview. Use the chevron to expand or fold that project
  independently.
- Press **⌘K** on macOS or **Ctrl+K** elsewhere to search project names, thread titles and
  artifact titles or paths. Search includes folded groups. Use the arrow keys to move between
  results, **Enter** to open one and **Escape** to clear the search. **Filter threads** narrows
  the list to running threads or those needing attention.
- Use **Go → Back** and **Go → Forward** to move through the pages you visited, including
  specific artifact revisions. A mouse’s back and forward buttons work too, as does a
  two-finger swipe if macOS is set to swipe between pages. The shortcuts are **⌘[** and **⌘]** on macOS, or **Ctrl+[** and **Ctrl+]**.
- Drag the sidebar edge to adjust the width. Double-click the edge to reset it. Use **⌘B** or
  **Ctrl+B** to hide or show the sidebar. The sidebar button stays available when folded.
- Project navigation and right-hand thread panels open beside your work by default. Under
  **Settings → Appearance → Sidebars**, clear **Pin the navigation sidebar** or **Pin the
  right panel** to open that side over the workspace instead.
- Below 1080 pixels wide, both sides automatically use overlays. Widening the window
  restores your choices. Settings uses the same navigation preference as the workspace.
- An overlay keeps your place in the conversation. Choose a destination, click outside or
  press **Escape** to dismiss it. Escape closes an open menu or clears a search first.
  When the terminal has focus, Escape goes to the shell. Opening the other overlay dismisses
  the first.
- **Settings → Appearance** lets you change the theme. A new profile uses Classic and follows
  the system light or dark appearance.

## Threads

Choose **New thread** on a project in the sidebar or press **⌘N** or **Ctrl+N**. You can also type
a request into the sidebar’s find field and choose **Start**. Write the request and select
an agent. The title comes from the opening sentence or first line. Use **Thread actions → Rename
thread** to change it. A thread stays with its project and checkout.

| Checkout         | Where changes appear                                                                   |
| ---------------- | -------------------------------------------------------------------------------------- |
| **Local**        | The project checkout, shared with other local threads and your editor                  |
| **New worktree** | A separate working copy under `.agentforge/worktrees/<threadId>` on `agent/<threadId>` |

A new folder can start with a local thread before the first commit. Once the project has a commit,
you can start a worktree from a branch, tag or commit. **Move to worktree** lets an idle local
thread take uncommitted changes with it. Session continuity depends on the provider's ACP fork
and load support.

Claude's **Plan mode** is read-only. A plan thread can inspect other threads and wait for work.
Exit plan mode to allow changes or delegation.

Press **⌘Enter** or **Ctrl+Enter** to send. **Enter** alone starts another line.
You can expand a completed group of tool calls to inspect the work behind a reply. Scroll up
to read earlier messages while the agent works and use the down arrow to return to the latest
reply.

Send a message while the agent works to steer its current turn where supported. Otherwise the
message is queued. **Stop** cancels the turn and clears its queue. An unsent draft stays in memory
when you switch threads or inspect an artifact.

## Subagents

Ask the agent in a thread to delegate. It calls `spawn_agent` and decides how to divide the work
under your instructions. You can specify a provider, model and lifetime in your request.

| Lifetime                 | Where to find it                                                                | What happens when the assignment ends                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Persistent** (default) | In **Subagents** and as a project thread under its parent when both are visible | Stays available for follow-up messages. The parent can call `close_agent` to stop the process and archive the thread. |
| **Disposable**           | In the parent's **Subagents** panel                                             | Releases its process automatically and keeps a read-only transcript with the parent. It cannot be restored.           |

A disposable worker runs in the parent's actual checkout, including when that checkout is a
worktree. Edits remain there after it closes. Give concurrent writers different files to avoid
conflicting changes. A persistent worker normally starts in its own worktree after the first
commit. Ask for local mode if it needs the project checkout's uncommitted edits.

The parent receives the initial assignment's result automatically, including links to published
outputs. If the parent is working, the message queues behind its turn. Later direct conversations
with a persistent worker have their own replies and unread status. **Subagents** keeps the outcome
of the initial assignment. Open a run for its transcript, or open its live thread to continue it.

Closing an active subagent cancels pending work. Closing a completed one preserves its original
result. To cancel a turn and keep the persistent thread open, ask the parent to use
`interrupt_thread`. [Agents](./agents.md#agentforge-tools) describes the full tool interface.

## Artifacts

The **Artifacts** panel collects files and documents from the thread and its direct subagents.
Expand **Artifacts** below a project in the sidebar to see all its published files and documents.
Choose **New document** from the project’s **…** menu to start writing one.

- **Files** are saved snapshots. Ask an agent to publish one or choose **Publish file** and enter
  a path relative to the thread's checkout, such as `reports/findings.md`. Choose a regular file
  up to 25 MiB. Links, paths outside the checkout, Git metadata and AgentForge metadata are excluded.
  Only publish files you intend to share with the project.
- **Documents** are editable Markdown shared within a project. Open one from the sidebar to edit it
  or browse earlier revisions. Saving checks for concurrent changes so an older draft cannot
  overwrite a newer revision.

Publishing different bytes from the same thread and path creates a new revision. Publishing the
same bytes again keeps the revision. A different thread publishing that path gets its own entry.
When names match, the sidebar shows the publisher under each name.
A completion link opens the returned revision. The panel opens the latest one. **Back** returns
to the conversation that opened it.

Preview Markdown, text or common raster images in the app. Text previews show up to 128 KiB.
HTML and SVG display as source. **Save As…** saves the full selected file revision, including
binary files. A snapshot stays in the project's database when its source changes or a thread is
deleted. Removing the project removes its stored outputs.

## Review and finish

**Diff** compares a local checkout with `HEAD`, or with an empty tree before the first commit.
Worktrees use their base branch. The diff includes untracked files Git doesn't ignore and leaves
your staging area intact. Select lines to leave comments and **Submit review** to send them
to the agent. **Commit** asks the agent to commit its work. Use your usual Git or pull request
workflow to land changes.

**Shell** opens a terminal for the thread. **Thread actions → Show tasks** opens its checklist.
Drag the divider to resize a panel. Use its tab bar to move it between the right sidebar and
the bottom split, which stays docked. Hiding the overlay keeps the selected tab, inspected
subagent and running shell available while you stay in the thread. Use the **×** in the tab
bar to close the selected panel.

## Archive and recovery

**Thread actions → Archive thread** stops the agent and hides the thread while keeping its
checkout and branch. Restore a persistent thread from **Archived threads**. The archive shows
the selected project’s threads, or all projects when opened from **Fleet**.
Deleting a thread also removes its worktree. Deleting
a parent removes its disposable transcripts. Persistent child threads remain accessible.

If a provider fails to start, the request stays in the transcript. Fix the provider, then use
**Edit message** to put the text back in an empty composer. Reattach any files before sending.
AgentForge records interrupted assignments on restart and starts agents again on demand.
