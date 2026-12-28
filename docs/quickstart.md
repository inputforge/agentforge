# Quickstart

## Before you start

Install [Node.js](https://nodejs.org/) 24 or later, npm and Git. Install and sign in to at least one
[agent](./agents.md). AgentForge can run Claude Code, Codex through `codex-acp`, Antigravity
or a custom ACP command. Check **Settings → Agents** to see which executables AgentForge can find.

From the AgentForge checkout, run

```sh
npm install
npm run dev
```

## Start with a folder

1. Choose **Add project** or the **+** next to **Projects**. Pick an existing checkout or a new
   local folder.
2. If the folder is outside a repository, choose **Initialize Git** to create a repository with a
   `main` branch. Existing files stay in place. AgentForge leaves them unstaged and makes no commit.
3. Select the project. Write a first message, choose your agent and model, and select **Start thread**.
   Use the local checkout for a new repository. **New worktree** becomes available after a first commit.

## Ask for a deliverable

For an agent that supports MCP over ACP, try this in a new project.

> Start a disposable worker to write a short getting-started guide in README.md and publish it
> as a file artifact. When it finishes, ask a persistent reviewer to check the guide and put its
> findings in a project document. Summarize both results. Leave the reviewer open for follow-up.

Open **Subagents** in the parent thread to inspect each run. The writer closes after returning its
result. The reviewer has a thread you can open and message. To finish, ask the parent to close the
reviewer with `close_agent`. You can restore the reviewer from **Archived threads**.

Open **Artifacts** to read the guide and notes. You can also expand the completion in chat to open
the exact revision the agent returned. **Save As…** exports a copy of a published file.

## Review the checkout

**Diff** includes staged edits, unstaged edits and new files Git doesn't ignore. It works before
the first commit. Select lines to comment and submit a review, or ask the agent to make another
pass. Commit when ready and use your usual Git or pull request workflow.

See [Workflow](./workflow.md) for checkouts, revisions and recovery, or
[AgentForge tools](./agents.md#agentforge-tools) for the tool contract.
