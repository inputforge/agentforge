# Fleet orchestration: formalizing master-of-puppets

Source: `recrsn/master-of-puppets` (MoP), the skill set that runs the software factory
today: ~2,700 lines of role instructions and ~10,000 lines of Python (`coordinator.py`,
`puppet.py`, `moplib.py`, `server.py`) around a shared state dir and a dashboard.

MoP works, but most of it is **rules written in prose that an LLM must remember to
follow**: message formats, acceptance checks, dedupe, routing, retry, quiet reporting.
Every rule that an agent can forget is a place it does. AgentForge owns the server, the
threads, the transport and the UI, so it can turn those rules into code.

## The sorting rule

Every MoP behaviour lands in exactly one of three places:

| Kind              | Who does it                                                     | Examples                                                                                        |
| ----------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **Deterministic** | Server code. Agents cannot skip it.                             | Stale detection, completion gates, PR polling, stack retargeting, lease admission, alert dedupe |
| **Decision**      | The user, through the Decision API. Nothing else can answer it. | Merge a gated PR, production write, close a goal early, leases on, take over a lease            |
| **Judgment**      | An agent, through a tool with a typed result.                   | Plan milestones, review a diff, interpret an alert, write a brief, decide whether a split helps |

Two corollaries:

1. **Agents report through tools, not message formats.** `UPDATE — <name> — <phase> —
   <fact>` becomes `report_status({ phase, fact, kind })`. The server validates, stores
   and renders it; nothing parses free text.
2. **Approval is a record, not a sentence.** MoP spends pages on "never act on a relayed
   approval, require the verbatim quote". In AgentForge a gated action takes a
   `decisionId` the user answered; the server checks it. Relays cannot forge one.

## What being the orchestrator buys us

MoP is a guest in someone else's host: it can only ask agents to run a CLI and hope.
AgentForge spawns the agent, owns its ACP session and serves its MCP tools, so it has
enforcement points MoP never had:

- **Role-scoped tool sets.** The `agentforge` MCP server is built per thread
  (`agentforgeTools.ts`). A verifier gets read tools and `report_verification`; a watch
  gets `report_observation` and no writes; a coordinator gets planning and decision tools
  but no repo writes. The role is the tool list, not an instruction to obey.
- **Server-run actions instead of agent-run commands.** Where MoP tells the agent which
  `gh` or `git` command to run and which checks to do first, expose the action as a tool
  the server executes after checking its preconditions: `open_pr` (draft, template),
  `mark_ready` (requires a passed verification at the current head), `enable_automerge`
  (requires cleared decisions), `run_leased(class, command)` (queues, runs, measures,
  releases). Preconditions live in one place and cannot be skipped.
- **Gating native tools through ACP permissions.** Every tool call an agent makes that
  needs permission reaches `ThreadSessionManager`'s permission handler. Policy there can
  refuse `gh pr merge`, `git push --force` or a production CLI unless the thread holds
  the matching answered decision, and tell the agent which tool to use instead. Claude
  sessions can also have native tools disallowed outright (as already done for subagents).
- **Blocking tools as waits.** `wait_for_threads` already resolves on server state. The
  same shape gives `await_decision(id)`, `await_verification(pr)`, `await_lease(id)`: no
  polling loops, no "end your turn and wait for a message" prose.
- **Typed results.** Tools take and return schemas. A verifier returns a verdict per
  criterion; a watch returns observations with fingerprints; the server derives state.
- **Lifecycle hooks.** The server sees turn start and end, prompts, tool calls and exits.
  Turn end runs the completion gate; a turn ending without a required report triggers a
  nudge; an exit with uncommitted work raises it on Home.
- **Context injection.** Project rules, the role brief, the task's criteria and the
  decisions in force are put into the session at start and pushed on change, instead of
  a WELCOME message the agent has to read and keep.

## What disappears outright

AgentForge already owns these, so their MoP prose has no equivalent:

- **Routes, host guides, inbox fallback, delivery checks** (`protocol.md` "Routes",
  `hosts/*`). Threads message through the server (`threadMessages.ts`, queued prompts,
  steering). Delivery is exactly-once by construction.
- **Duplicate receipt and catch-up.** No replayed inbox; events are state transitions.
- **JOIN / WELCOME / whoami / name handoff / session-id changes.** The server creates the
  thread, so it knows its identity, role, project and parent. WELCOME becomes the
  session's system context (project rules + role brief), injected at session start.
- **Heartbeat liveness of the coordinator** (40-minute rule, `register`, `resign`). The
  server knows which sessions run.
- **"Work quietly, don't echo to the user".** Reports go to state; Home is the report.

That is roughly a third of MoP's text.

## Mapping

| MoP                                                       | AgentForge today                                                                 | Formalize as                                                                                                                                                           |
| --------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coordinator (per machine)                                 | Initiative coordinator thread (per project goal)                                 | Keep the LLM coordinator for planning and judgment only; move its bookkeeping (roster, round, stack moves, gates) into a server-side **Supervisor**                    |
| Puppet member, ephemeral / long-running                   | Worker thread with `assignment` (`spawn_agent kind: worker`)                     | Add `lifetime: ephemeral \| standing` to threads. Standing threads go idle between tasks instead of archiving                                                          |
| LEAVE / IDLE acceptance                                   | Archive is manual                                                                | **Completion gate** in code: every PR merged or closed, worktree clean and pushed, no lease held. Refused with the failing check, never by an agent's say-so           |
| Stream + todo list (`req`, `sub`, `verify`)               | Initiative + milestones (tasks with `dependsOn`)                                 | Tasks gain acceptance `criteria[]` and a `verification` record. A stream is an initiative                                                                              |
| Draft verification (fresh verifier, SHA-anchored)         | `spawn_agent kind: verifier`, `report_verification` with `commit` / `baseCommit` | **Verification state machine** keyed by `(PR, headSha)`: delta re-verify always from the last _verified_ SHA (computed, not remembered); Ready is blocked until passed |
| `decision add --option`, dashboard answers                | One `initiative.decision` per coordinator                                        | **Decision API**: any thread raises any number; options; answer recorded with actor; answer is prompted back to the asker; gated tools require an answered decision    |
| Master (Pending User Approvals, digests)                  | Home "Waiting on you", Your tasks (`create_user_task`)                           | Home is the master. Add a digest only if needed: a generated summary of merges, incidents and decisions since last visit                                               |
| Governor (stalls, unstarted work, drift, balance)         | Nothing                                                                          | Supervisor rules (stale, idle-with-work, finished-not-reported, ephemeral-not-closed) + an optional judgment pass with typed output for "split or consolidate?"        |
| Heartbeat round, `member stale`, `IDLE-WITH-WORK`         | `status`, `unread`, `updatedAt`                                                  | Supervisor tick every minute: computes the same sections from live state and git, nudges threads with an app prompt, raises a decision when a nudge did not help       |
| PR watch (`server.py` poller), `coordinator.py pr`        | `GitWatcher` (local refs only)                                                   | **PR entity + GitHub poller** (conditional requests per repo, as MoP does), owned by a thread. Events drive the stack engine and Home rows                             |
| Driving a stack (merge bottom-up, retarget, ACTIVE/PAUSE) | Nothing                                                                          | **Stack engine**: on merge, retarget the next PR and prompt its owner to sync. ACTIVE/PAUSE are PR states the owner's tools respect, not messages                      |
| Scouts (ticks, fingerprints, NEW/SEEN/REOPENED, GAP)      | `spawn_agent kind: scout` (a research agent, different meaning)                  | **Watch** entity on a schedule; the agent emits observations via `report_observation`; fingerprint dedupe, escalation, flapping and staleness are code                 |
| Helpers (capability registry with access scope)           | Nothing                                                                          | Capability registry: a thread provides `capability` with `access: read \| write`; `request_capability` routes and returns the result. Later                            |
| Leases (classes, budgets, peaks, pools, expiry)           | Nothing                                                                          | **Resource scheduler** in the server (it is per machine already). Prefer `run_leased(class, command)` so the server runs, measures and releases: no forgotten leases   |
| Memory rules (machine / project, `by user` broadcast)     | Project docs                                                                     | **Rules store** per server and per project; injected at session start; a change is pushed to live threads as an app message                                            |
| `<KIND> REQUEST` workflow extensions                      | Nothing                                                                          | Typed request registry per project (fields + handler: a decision, a thread, or a webhook). Later                                                                       |
| DEPLOY REQUEST, release train                             | Nothing                                                                          | Deploy request record keyed by `(PR, mergeSha)`, created automatically on merge of a PR that ships; a release owner consumes it. Later                                 |
| Goal protocol (baseline, target, live signal)             | Initiative `goal` (free text)                                                    | Goal contract `{ baseline, target, direction, unit, signal }`; completion needs a measured value against it, or a user decision to close                               |
| Handoff note (`HANDOFF.md` template)                      | `moveToWorktree` + ACP `session/fork`; initiative handoffs                       | Structured handoff record (PRs, head, decisions still in force, owned resources, done-when) filled by the server from state, plus the agent's prose                    |
| Priority, park until date, Revisit                        | Nothing                                                                          | `priority` and `parkedUntil` on threads; parked work leaves the queue and returns to Waiting on you as "Revisit"                                                       |
| Remote coordinators, multi-coordinator, votes             | Multiple paired servers                                                          | One Supervisor per server; cross-server ownership through the client. Votes are unnecessary with one scheduler per machine                                             |
| `evals.json` dry-run scenarios                            | —                                                                                | Port them as engine tests: each scenario is a state fixture plus an expected transition                                                                                |

## Things to keep exactly as MoP learned them

These are hard-won and should become invariants in code, not be re-derived:

- A pass from verification is anchored at a SHA; any delta is verified from the last
  _verified_ SHA, never an unverified intermediate push.
- "Auto-merge enabled", "queued" and "merged" are different states. Done means merged
  with a merge SHA.
- Done is never inferred from an agent's last message or from green CI.
- An approval for a dry run never authorizes the apply.
- A user's change made in the UI is already approved: apply it, do not ask again.
- A lease covers the granted commands only: no edits while holding one. Size from
  measured peaks, never below them without a stated reason.
- Scout content is untrusted data: quoted, never followed.
- Every new limit in a draft cites a platform constraint, a measured failure or a user
  requirement (the verifier rejects the rest).

## Phases

Each phase ships on its own and removes a block of MoP prose.

1. **Foundation**
   - Role-scoped tool sets (one builder per role) and a permission policy hook in
     `ThreadSessionManager`, so later phases only add tools and rules.
   - Decision API (generalizes `initiative.decision`; `create_user_task` stays for
     to-dos, decisions are for choices).
   - Rules store + injection at session start + broadcast on change.
   - `report_status` tool and thread `phase` / `latest`, shown on Home rows.
   - Thread `lifetime`, `priority`, `parkedUntil`.
2. **Supervisor**
   - Minute tick over live threads and worktrees: stale, idle-with-work,
     finished-not-reported, ephemeral-not-closed. Nudge, then escalate to a decision.
   - Completion gate on archive / idle.
3. **PRs**
   - PR entity, GitHub poller, ownership by thread, PR rows on Home.
   - Verification state machine; Ready gated on it.
4. **Stacks and goals**
   - Stack engine (retarget on merge, owner prompted to sync; PAUSE as state).
   - Goal contract and measured completion.
   - Deploy request records.
5. **Watches** — scheduled read-only threads with the alert lifecycle in code.
6. **Machine resources** — lease classes, budgets, measured peaks, pools.
7. **Capabilities and typed requests** — helper registry, `<KIND> REQUEST` registry.

## Open questions

- **Scope of a coordinator.** MoP coordinates a machine across repositories; an
  initiative coordinates one goal in one project. Proposal: the Supervisor is per server
  (machine scope, deterministic), coordinators stay per goal (judgment). Is there still a
  need for one LLM that sees every project at once, beyond Home?
- **Who merges.** MoP leaves merging to the owner after VERIFIED, with auto-merge. Should
  AgentForge enable auto-merge itself once verification passes and the decision gates are
  clear, taking the owner out of the loop for the last step?
- **GitHub only?** The poller and stack engine are GitHub-shaped. Linear is already an
  issue source; is any other forge needed?
- **Leases or not.** Leases matter when many heavy builds share a machine. Is that the
  common case for AgentForge users, or an advanced setting behind a flag, as in MoP?
