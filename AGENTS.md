# AGENTS.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Development (Vite dev server + Electron, concurrently)
npm run dev

# As dev, with the Chrome DevTools Protocol on :9333 (inspect or screenshot the renderer
# from outside the app, e.g. chrome://inspect or a CDP client)
npm run dev:debug

# Electron only (rebuilds main/preload first; renderer comes from the Vite dev server)
npm run dev:electron

# Electron with a launchd-like environment — reproduces a Dock/Finder launch from a
# terminal. This is the ONLY regression test for the PATH-resolution code path.
npm run dev:electron:clean

# Frontend only (Vite dev server on :5173)
npm run dev:frontend

# Standalone server bundle (packages/server/out/server.js) for running on another machine:
#   node packages/server/out/server.js serve [--data-dir DIR] [--listen HOST:PORT]
#   node packages/server/out/server.js pair --host <address-clients-reach>
#   node packages/server/out/server.js devices | revoke <id>
npm run build:server

# Type-check every package
npm run typecheck

# Backend tests — vitest on Node (see "Runtime" below)
npm test
npm run test:watch

# The protocol suite on Electron's Node: its BoringSSL lacks ciphers plain Node has
npm run test:electron

# Format + lint (oxfmt/oxlint, not prettier/eslint)
npm run check

# Production build (renderer, main/preload, and the server bundled beside them)
npm run build

# Package an unsigned .app for local testing
npm run package:dir
```

Package manager: **npm** with workspaces. Add a dependency to the package that uses it:
`npm install <pkg> -w @agentforge/<name>`.

### Monorepo layout

| Package             | Role                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------- |
| `packages/common`   | Domain types, the server RPC contract (`rpc.ts`), the desktop IPC contract (`ipc.ts`) |
| `packages/protocol` | The wire: TLS-PSK transport, JSON-RPC 2.0 (MessagePack), pairing, RPC client          |
| `packages/server`   | `agentforge-server`: projects, threads, agents, git, SQLite                           |
| `packages/ui`       | The React renderer                                                                    |
| `packages/desktop`  | Electron main/preload: spawns the local server, routes to every server                |

Packages are source-only: `exports` map `"./*"` to `./src/*.ts`, so imports read
`@agentforge/common/types`, and esbuild/Vite/vitest consume TypeScript directly.

## Runtime — read this first

AgentForge is a **client and any number of servers**. There is no HTTP and no WebSocket.

- **Server** (`agentforge-server`) owns projects, threads, agents and the database. It
  listens on a local socket (`<dataDir>/server.sock`, mode 0600; a named pipe on Windows)
  and, when remote access is on, on TCP. TCP is TLS with pre-shared keys (see
  "Wire protocol").
- **Desktop** (Electron main) always spawns a local server as a child process
  (`localServer.ts`: Electron's own Node via `ELECTRON_RUN_AS_NODE`, reporting ready over
  a Node IPC channel and exiting when it closes), connects to it and to every paired
  remote server, and routes the renderer's calls by `serverId`.
- **Renderer** talks only to main, over Electron IPC.

The server runs on **Node** (Electron's bundled 24.18.0 / ABI 148 locally, any Node ≥ 24
remotely). esbuild bundles both the server and the Electron entrypoints. Two hard
consequences:

- Backend tests run under **vitest on Node**, the same runtime family we ship.
  `node:sqlite` and node-pty are both runtime dependencies, so do not introduce a
  test runner that executes backend tests outside Node.
  `vitest.config.ts` is separate from `vite.config.ts` on purpose (vitest prefers it):
  the renderer's React/Tailwind plugins have no business loading for Node tests. It
  pins `pool: "forks"` — node-pty is a native N-API addon, and a forked child is a
  plain Node process, which is what the addon expects — and raises the timeout, since
  the pty suite polls real shells.
- **`packages/server` must use Node APIs.** `packages/server/src/tsconfig.json` sets
  `"types": ["node"]` so incompatible runtime globals become compile errors.

`packages/server` must also never import `electron`: it runs headless on machines with
no display. Anything that needs the desktop (folder pickers, OS notifications, the Dock
badge, file pickers) lives in `packages/desktop` and is a client method, not a server one.

## Architecture

AgentForge runs AI coding agents (Claude Code, Codex, or custom ACP agents) as **threads**
across many repositories (**projects**), and tracks their work as **tasks**.
Tickets do not exist: GitHub/Linear issues are only imported into threads as tasks.

### Domain model

- **Thread** — a conversation with one agent in one project. `mode` is `local` (the project
  checkout) or `worktree` (`<repo>/.agentforge/worktrees/<threadId>` on `agent/<threadId>`).
  A local thread can move to a worktree later (`ThreadService.moveToWorktree`: choose a
  start point, optionally copy uncommitted changes, then ACP `session/fork` into the new
  cwd so the conversation carries over), and an idle thread to another project
  on its server (`moveToProject`: the conversation is forked, the code stays behind). `planMode` threads are Claude-only and read-only.
- **System chat** — the one thread with `projectId: null` per server (`system.start`,
  `threadStmts.system()`), run in `<dataDir>/system`. It works across projects: its tools
  are `list_projects`, the thread tools and `control_agentforge` (`systemControlTools.ts`:
  any server method except pairing, remote access, integration credentials and UI plumbing)
  and `open_in_ui` (a `navigate` event that only the local server's window obeys),
  and it does project work by spawning workers (`projectId` required). No docs, tasks, initiatives, worktrees or archive; delete it to
  start over. `threads.list`/`threads-sync` never include it (`ProjectThread` is every other
  thread); it arrives as `system-updated` and then `thread-updated`. Home's bar talks to the
  local server's.
- **Task** — a checklist item in a thread: `todo` / `in_progress` / `done`, `source`
  `user` | `agent` | `plan` | `issue`, `assignee` `agent` | `user`. An initiative's
  agent tasks are its milestones. Moving an agent task to `in_progress` (`tasks.move`)
  prompts its agent to work on it, queued behind a running turn. A `user` task is a to-do
  an agent handed the human (MCP `create_user_task`); it is listed under Your tasks on
  Home, and moving it to `done` tells the agent (`ThreadService.userTaskDone`).

### Process model

1. `threads.create` → `ThreadService` makes the worktree if asked, then
   `ThreadSessionManager` starts the agent and sends the prompt.
2. Agents speak **ACP** (Agent Client Protocol), not raw PTY: every agent is a child
   process speaking ndJSON over stdio (`acpConnection.ts`, `agentProcess.ts`). `claude-code`
   runs the bundled `claude-agent-acp` adapter (`packages/desktop/out/claude-agent-acp.js`) on
   Electron's Node via `ELECTRON_RUN_AS_NODE`; `codex`/`custom` run the user's binary.
3. Session start: initialize → register the `agentforge` MCP server over ACP
   (`agentforgeTools.ts`, injected via `threadSessions.provideTools` at boot; only when the
   agent advertises `mcpCapabilities.acp`) → fork, else `loadSession` (history replay
   suppressed), else `newSession` → set plan mode. Claude sessions that get the server also
   get `_meta.claudeCode.options.disallowedTools` = its native subagent tools
   (`CLAUDE_CROSS_THREAD_TOOLS`), so delegation goes through threads instead.
4. Tasks arrive from the MCP tools (`list_tasks`/`create_task`/`create_user_task`/`update_task`), from ACP
   `plan` updates (`TaskService.syncPlan`), from plan-mode `ExitPlanMode`
   (`replacePlanUnits`), from the user, and from issue imports.
5. A turn ending sets the thread `idle`/`error` and `unread`; queued prompts are sent
   first. Unread or errored threads are what the sidebar and Dock badge count
   (`common/attention.ts`).

`ShellSessionManager` separately provides real PTYs (node-pty) for the thread shell.

### Agent binaries are the user's, not ours

**AgentForge does not ship `claude` or `codex-acp`, and must not start.** They are ~200MB
per-arch native binaries each; bundling them would mean a staging script, per-arch
`extraResources`, individually codesigning nested Mach-Os, and ~580MB per architecture.
The user installs them like any other CLI and we resolve them from `PATH`:

- `lib/which.ts` — the dependency-free PATH walk both resolvers share.
- `CodexService.resolveBinaryPath()` — `CODEX_ACP_PATH` → PATH → null.
- `claudeAcpChannel.resolveClaudePath()` — `CLAUDE_CODE_EXECUTABLE` → PATH → null. It
  **sets `CLAUDE_CODE_EXECUTABLE`** before constructing `ClaudeAcpAgent`, because that
  ctor takes no options: `acp-agent.js`'s `claudeCliPath()` reads the env var and, only
  if unset, falls back to resolving its own per-arch optional dep out of `node_modules` —
  which does not exist inside an asar.

This is why `resolveUserPath.ts` is load-bearing rather than a nicety: a Dock launch has
no user PATH, so without it every agent lookup fails in a packaged app.

Note `@anthropic-ai/claude-agent-sdk` (a dep of `@agentclientprotocol/claude-agent-acp`)
still pulls a ~209MB `claude` into `node_modules` via its own arch-gated optional deps.
We never use it — resolution goes through PATH — and `node_modules` is excluded from the
packaged app, so it costs dev disk only.

### Electron (`packages/desktop/src/`)

- `main.ts` — orchestration only. Order is load-bearing: `app.setName` → register the
  `app://` scheme as privileged → `resolveUserPath()` → `whenReady` → start the local
  server and the `ServerRegistry` → `registerIpc()` → create window. `before-quit` stops
  every connection and then the local server, so agents/PTYs are not orphaned. Holds a
  single-instance lock (a second instance would double-resume agents and race
  single-writer SQLite). It also taps every server's events for OS notifications and the
  Dock badge (`osNotifications.ts`, `badge.ts`).
- `localServer.ts` — spawns `out/server.js serve --data-dir <userData>` and restarts it
  with backoff if it crashes.
- `serverConnection.ts` — one connection to one server: reconnect with backoff (capped at
  30s), heartbeat for remotes, PTY subscriptions re-established after a reconnect.
- `serverRegistry.ts` — the local server plus remotes remembered in
  `userData/servers.json` (address, device id, and the device secret sealed with
  `safeStorage` via `secretBox.ts`). `pair(link)` trades the link for device credentials
  and stores the server.
- `preload.ts` — exposes exactly one object via `contextBridge` (`AgentForgeBridge`).
  No raw `ipcRenderer`, no Node.
- `registerIpc.ts` / `ipcEnvelope.ts` — IPC dispatch (server calls carry a `serverId`;
  client calls are handled in main) and the main↔preload wire format.
  Handlers throw normally; main catches and returns `{ok:false,error}`; preload rethrows
  a clean `Error`. This exists because Electron otherwise mangles rejections into
  `Error invoking remote method 'af:invoke': ...`, and the UI renders `.message` raw.
- `window.ts` — `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, CSP,
  and `setWindowOpenHandler` (agent-authored markdown links would otherwise open windows).
  Also `titleBarStyle: "hiddenInset"` + `titleBarOverlay` on macOS: the overlay is what
  populates the `titlebar-area-*` CSS env vars that `.app-titlebar` (`packages/ui/src/index.css`)
  reads to keep content clear of the traffic lights. The docs call `titleBarOverlay`
  Windows/Linux-only; that is stale, and it is verified working on macOS.
- `windowState.ts` — window geometry remembered in `userData/window-state.json`. Saves
  `getNormalBounds()` (not `getBounds()`, which is the display while maximised) plus the
  maximised/fullscreen flags, and validates the restored frame still overlaps a live
  display — a saved position on an unplugged monitor is unrecoverable, because a hidden
  title bar is the only drag handle. The 1440x900 default is clamped to the work area: it
  is bigger than a 14" MacBook's.
- `resolveUserPath.ts` — a Dock/Finder launch inherits launchd's PATH
  (`/usr/bin:/bin:/usr/sbin:/sbin`), not the user's shell PATH. Resolves the real PATH
  once, before anything spawns. Without it, `git` and the agent CLIs are not found.

### Thread links

`agentforge://thread/<id>` (`common/threadLink.ts`) opens a thread on whichever connected
server has it. Main holds a link that arrives before the renderer calls `links.ready`. Only
packaged builds register the scheme with the OS. Pairing links share the scheme but are only
ever pasted into Settings: following one must not pair.

### Renderer loading

Production serves the built renderer over a **custom `app://` standard scheme**
(`protocol.handle`), never `file://`. This is not cosmetic: `file://` yields an opaque
origin, which CORS-blocks the ES module entry and the `?worker&url` ESM worker. Dev loads `http://localhost:5173` (Vite).

### Backend (`packages/server/src/`)

- `main.ts` — the `agentforge-server` CLI: `serve`, `pair`, `devices`, `revoke`. With a
  Node IPC channel (spawned by desktop) it reports ready over it and exits on disconnect.
- `server.ts` — `startServer({dataDir, version})`: loads the identity, starts the backend,
  and opens the local listener and, if enabled, the remote one. Changing remote access
  opens the new listener before closing the old one, then disconnects paired devices.
- `bootstrap.ts` — `startBackend({dataDir, server})` → `{handlers, shutdown}`.
  Runs the startup sequence (`initDb(dataDir)` → watch every project's refs → mark turns
  that were running at quit as interrupted, and watch live worktrees). Boot never asks
  for a repo: projects are added from the UI (a folder picker on the desktop for the
  local server, the `fs.listDirectory` browser for a remote one → `projects.add`).
- `api/handlers.ts` — implements `ServerHandlers` from the contract. Plain functions.
- `api/hub.ts` — `ConnectionHub`: every connected client, local or remote. Validates
  method names, replies, broadcasts events, and drops a device's connections on revoke.
- `api/broadcast.ts` — `broadcastNotification()` plus the per-session PTY scrollback ring
  (600 chunks, kept from spawn) so a late-attaching terminal replays history.
- `services/DeviceService.ts` — paired devices and one-time pairing tokens (10 minutes,
  single use, redeemed in a transaction).
- `services/attachmentStore.ts` — files a remote client uploads (`attachments.upload`),
  since the server cannot read paths on the client's disk. Pruned after 7 days.
- `db/database.ts` — SQLite via **`node:sqlite`**. `initDb(dataDir)` is explicit and lazy:
  there must be **no filesystem or DB side effect at import time** (a packaged app's cwd is
  `/`, so an import-time `mkdirSync` would EACCES before any code could intervene). One
  app-scoped DB at `<userData>/agentforge.db` holds every project. Tables: `projects`,
  `threads` (`project_id`, null for the system chat; `chat_state` holds the serialised conversation), `tasks`
  (`thread_id`), `diff_comments` (`thread_id`), `integration_configs` (`scope`: `''` global
  or a project id), `paired_devices`, `pairing_tokens`, `_migrations`. Project data cascades from `projects`.
  - Migrations run with **foreign keys off** (checked with `foreign_key_check`, then turned
    on), as SQLite's table-rebuild procedure requires: dropping a parent table with them on
    cascades into its children. node:sqlite enables them by default.
  - `node:sqlite` has **no** `db.query()` and **no** `db.transaction()` helpers.
    A module-level statement cache provides `q()` (a naive prepare-per-call is measurably
    slower), and `migrator.ts` hand-rolls BEGIN/COMMIT/ROLLBACK. Named params bind
    `$`-prefixed keys verbatim.
- `services/ShellSessionManager.ts` — PTYs via **node-pty**. `onData` delivers `string`
  (already UTF-8 decoded — do not add a decoder). `onExit(sessionId, exitCode)`.
- `services/acpConnection.ts` — one ACP client connection (unstable SDK) plus the
  MCP-over-ACP provider. `agentProcess.ts` — command building and spawning; resolves codex
  through `codexService.resolveBinaryPath()` (`CODEX_ACP_PATH` → PATH).
- `services/ThreadSessionManager.ts` — live agent sessions per thread: start/restart/fork,
  prompt queue, interrupt, permission handling (plan-mode aware), chat state persistence.
- `services/ThreadService.ts` — thread lifecycle: create, archive/unarchive/delete, move
  to worktree, base branch, rebase.
- `services/TaskService.ts` / `taskTools.ts` — task writes (each broadcasts
  `tasks-updated`) and the `agentforge` task tools.
- `services/threadTools.ts` — cross-thread collaboration over the same server:
  `list_threads`, `read_thread`, `spawn_agent`, `send_message`, `wait_for_threads`,
  `interrupt_thread`. A message is a prompt (`threadMessages.ts` frames the sender),
  delivered by starting an idle receiver or steering its active turn. `wait_for_threads` resolves on
  `ThreadSessionManager.whenIdle`; `turnWaits.ts` refuses a wait that would close a cycle,
  since a waiting thread cannot finish until the threads it is waiting for finish. Plan-mode threads may read and wait but
  not create, message or interrupt.
- `services/ProjectService.ts` — add/update/remove projects. `gitFor(projectId)` /
  `gitForThread(threadId)` are how handlers reach a repo: nothing assumes "the" repo.
  Removing a project stops its threads and removes their worktrees; the repo itself is
  untouched.
- `services/GitWatcher.ts` — one watcher set per project (HEAD, refs) plus one per live
  thread. `diffBase(thread)`: worktree threads diff against `baseBranch`, local threads
  against `HEAD`. `branch-updated`/`branches-updated` carry `projectId`.
- `services/GitWorktreeManager.ts` — `git` CLI wrapper: worktree create/remove, diff,
  working-tree snapshot/apply and rebase.

### Frontend (`packages/ui/src/`)

- Single Zustand store (`store/store.ts`). No router, no React Query, no context.
- Two panes: `projects/ProjectSidebar` (projects with their threads and documents, never
  tasks) and a content pane, chosen in `App.tsx` `Workspace`: `overview/Home` (all
  projects: the work queue under a floating bar that talks to the system chat, which moves
  into a column beside the queue once a conversation exists;
  `overview/Welcome` before the first project) or `overview/ProjectOverview` (one project:
  Home scoped to it, or `OverviewWorkspace` once it has an initiative, with the queue, its
  milestones and its coordinator chat). `lib/workItems.ts` decides which queue section a
  thread is in. There is no task board. `overview/ProjectDocPage` (a document opened
  from the sidebar), or `thread/ThreadView` (an open thread: chat as the main pane; Diff, Shell, Tasks and
  Initiative are panels docked in a right vsplit or bottom hsplit, `thread/ThreadDock`).
  The split layout (`store/threadLayout.ts`) is shared by all threads and persisted in
  `localStorage`. Panels render through portals into long-lived host elements that a dock
  adopts, so moving a panel between splits never remounts it (the shell would lose its PTY). Each pane owns its top edge through `layout/PaneBar` (an `.app-drag`
  window drag region); there is no window-wide header. `selectProject` clears
  `activeThreadId`, and `closeThread` returns to the selection's overview.
- `lib/api.ts` — typed wrappers over the bridge. Calls about a project, thread or task
  find their server through the store (`setServerResolver`); calls with no such anchor
  (`projects.list`, `server.*`, `devices.*`, global integrations) take a `serverId`.
  The store keeps per-server maps (`projectsByServer`, `threadsByServer`,
  `serverOfProject`) and flattened `projects`/`threads` for the rest of the UI. The
  sidebar groups projects by server once there is more than one.
- `hooks/useSessionSocket.tsx` — subscribes to `SessionEvent`s and patches the store.
  Despite the name there is no socket; IPC has no connection to lose and nothing reconnects.
- `hooks/useForgeTerminal.ts` — xterm ↔ `bridge.pty.*`. Takes a bare session id.
- The renderer touches **no** Node API. Keep it that way (`sandbox: true` depends on it).

### Shared (`packages/common/src/`)

- `types.ts` — single source of truth for domain types shared by both sides.
- `rpc.ts` — **the server contract**: `ServerMethods`, `SERVER_METHOD_NAMES`,
  `ServerEvent`. Adding a server capability means adding it here first; `ServerHandlers`
  conformance is compiler-enforced.
- `ipc.ts` — **the desktop contract**: Electron channel names, `ClientMethods` (what main
  itself answers: `servers.*`, dialogs, attachment pickers), `ClientEvent`, and
  `AgentForgeBridge`.

### TypeScript project references

One `tsconfig.json` per package, linked via project references from the root.
`npm run typecheck` checks them all. Node packages extend `tsconfig.node.json`
(`"types": ["node"]`).

## Code conventions

- **Renderer UI follows `DESIGN.md`** (system font, 4px unit, themeable role tokens such as
  `bg-canvas`/`text-fg-muted`, shared `btn-*`/`field`/`PaneBar` building blocks). Themes live
  in `packages/ui/src/theme/` (CSS variables, xterm palette, diff theme). Read it before adding or
  restyling a component. `scripts/check-design.ts`, run by `npm run check`, enforces its
  mechanical rules.
- `index.ts` files must only contain barrel exports (`export * from "./module"`). All actual
  implementation goes in a sibling file named after what it does (e.g. `store.ts`,
  `database.ts`, `registry.ts`).
- No stubs; hard cutover; no backward compat.

## IPC protocol (renderer ↔ main)

Contract: `packages/common/src/ipc.ts`. The renderer reaches it only through the preload bridge
(`window.agentforge`).

| Channel              | Direction     | Payload                                                               |
| -------------------- | ------------- | --------------------------------------------------------------------- |
| `af:invoke`          | renderer→main | `[serverId, ServerMethod, unknown[]]`; replies with an envelope       |
| `af:client`          | renderer→main | `[ClientMethod, unknown[]]`; replies with an envelope                 |
| `af:event`           | main→renderer | `[serverId, ServerEvent]`                                             |
| `af:client-event`    | main→renderer | `ClientEvent` (`servers-updated`, `focus-thread`, `open-thread-link`) |
| `af:pty:data`        | main→renderer | `[serverId, sessionId, string]`                                       |
| `af:pty:exit`        | main→renderer | `[serverId, sessionId, exitCode]`                                     |
| `af:pty:write`       | renderer→main | `[serverId, sessionId, string]`                                       |
| `af:pty:resize`      | renderer→main | `[serverId, sessionId, cols, rows]`                                   |
| `af:pty:subscribe`   | renderer→main | `[serverId, sessionId]` — replays scrollback, then streams            |
| `af:pty:unsubscribe` | renderer→main | `[serverId, sessionId]`                                               |

`ServerEvent` types: `thread-updated`, `threads-sync`, `tasks-updated`, `chat-updated`,
`diff-updated`, `notification`, `projects-updated`, `branch-updated`, `branches-updated`,
`devices-updated`, `server-updated`, `system-updated`, `navigate`.

## Wire protocol (client ↔ server)

`packages/protocol`. **JSON-RPC 2.0** (vscode-jsonrpc) with `Content-Length` framing; the
body is MessagePack, so a `Uint8Array` (an attachment upload) travels as raw bytes.
Contract methods are requests with positional params (`rpc.ts` `request()` always passes
`ParameterStructures.byPosition` and trims trailing `undefined`s). Server pushes are
notifications: `event`, `pty/data`, `pty/exit`; PTY input is `pty/write`, `pty/resize`,
`pty/subscribe`, `pty/unsubscribe`; `ping` is a request.

- **Local socket**: no transport security. The socket's 0600 mode is the access control.
- **TCP**: TLS 1.2 `ECDHE-PSK-CHACHA20-POLY1305`, no certificates (`transport.ts`). Not
  TLS 1.3: Electron's BoringSSL has no TLS 1.3 external PSK. The PSK identity says which
  secret the client holds; an unknown one fails the handshake, so nothing
  unauthenticated reaches JSON-RPC.
  - `device:<id>` — the device's own 32-byte secret (`paired_devices.secret`).
  - `pair:<tokenId>` — the secret from a pairing link
    (`agentforge://pair?host&port&token`, token = 8-byte id + 32-byte secret, 10 minutes).
    The connection may only call `pair.complete(name, previous?)`, which redeems the
    token and returns `{serverId, serverName, deviceId, secret}`; the client reconnects
    as the device. `previous` is an HMAC of the token id under an old device secret, so
    re-pairing replaces that device without sending its secret.

The server id is random (`identity.json`), not derived from a key.

## Key env vars

| Var                      | Default                | Purpose                                                        |
| ------------------------ | ---------------------- | -------------------------------------------------------------- |
| `AGENTFORGE_DEV`         | unset                  | Load the renderer from the Vite dev server instead of `app://` |
| `CLAUDE_CODE_EXECUTABLE` | PATH lookup            | Override the path to the `claude` binary                       |
| `CODEX_ACP_PATH`         | PATH lookup            | Override the path to the `codex-acp` binary                    |
| `LOG_LEVEL`              | `info`                 | Backend log level                                              |
| `LOG_FORMAT`             | pretty                 | Set to `json` for structured logs                              |
| `AGENTFORGE_DATA_DIR`    | `~/.agentforge-server` | Standalone server's data directory (desktop passes `userData`) |

## Known gaps

- **Linux is gated out of packaging.** node-pty ships no Linux prebuild (darwin-arm64/x64
  and win32-arm64/x64 only); Linux needs a from-source `node-gyp` build.
- **node-pty's `spawn-helper` ships mode 644** (upstream microsoft/node-pty#919). Without
  the execute bit every spawn dies with `posix_spawnp failed.` `scripts/fix-node-pty.ts`
  runs on `postinstall` because package installation can restore mode 644;
  packaging additionally needs `asarUnpack` + an `afterPack` chmod, as the bit does not
  survive asar.
