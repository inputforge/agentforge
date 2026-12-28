/**
 * Electron main: the window, the OS surface, and a router to every server.
 *
 * The backend is not in this process. Main starts the local server as a child
 * (`localServer.ts`), connects to it and to any paired remote servers
 * (`serverRegistry.ts`), and forwards each renderer call to the server it names.
 *
 * ── Startup order is load-bearing ──────────────────────────────────────────────
 *   1. `app.setName()`                    before ANY getPath("userData"), or dev
 *                                         writes its DB to a directory literally
 *                                         named "Electron"
 *   2. `registerSchemesAsPrivileged()`    before ready; Electron reads the table
 *                                         when the network service boots and
 *                                         silently ignores later calls
 *   3. `await resolveUserPath()`          before ANYTHING spawns — a Dock launch
 *                                         has launchd's PATH, not the user's
 *   4. `await app.whenReady()`
 *   5. start the local server             its data directory is userData, so the
 *                                         database is app-scoped; projects are added
 *                                         from the UI, never at boot
 *   6. register IPC                       before the window can invoke anything
 *   7. `createWindow()`
 */

import { LINK_SCHEME, parseThreadLink } from "@agentforge/common/threadLink";
import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import {
  app,
  BrowserWindow,
  dialog,
  type BrowserWindow as Win,
  type MessageBoxOptions,
  type OpenDialogOptions,
  systemPreferences,
} from "electron";

import {
  type AppCommand,
  type ClientEvent,
  IPC_CLIENT_EVENT,
  IPC_EVENT,
  IPC_PTY_DATA,
  IPC_PTY_EXIT,
  LOCAL_SERVER_ID,
} from "@agentforge/common/ipc";
import type { ServerEvent } from "@agentforge/common/rpc";
import type { FileArtifactContent, PromptAttachment, Thread } from "@agentforge/common/types";
import { refreshBadge } from "./badge.ts";
import { LocalServer } from "./localServer.ts";
import { createLogger, logFilePath } from "./logger.ts";
import { buildMenu } from "./menu.ts";
import { notifyIfUnfocused } from "./osNotifications.ts";
import { registerIpc } from "./registerIpc.ts";
import { assertGit, resolveUserPath } from "./resolveUserPath.ts";
import type { ServerConnection } from "./serverConnection.ts";
import { keychainSecretBox } from "./secretBox.ts";
import { ServerRegistry } from "./serverRegistry.ts";
import {
  APP_ORIGIN,
  applyCsp,
  createWindow,
  isDev,
  registerAppProtocol,
  registerAppScheme,
} from "./window.ts";

const log = createLogger("main");

let mainWindow: Win | null = null;
let localServer: LocalServer | null = null;
let servers: ServerRegistry | null = null;

/** Uploads larger than this are refused before they are read into memory. */
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

// ─── Step 1+2: must run synchronously, before ready ────────────────────────────

/**
 * `app.setName` must precede every `getPath("userData")` call. Electron derives
 * userData from the app name, and in dev the name defaults to "Electron" — so a
 * single early getPath would pin the database and the log file into
 * `~/Library/Application Support/Electron`, silently diverging from packaged runs.
 */
app.setName("AgentForge");
registerAppScheme();

// ─── Crash visibility ─────────────────────────────────────────────────────────

/**
 * Surface, never swallow.
 *
 * A GUI app has no terminal, so an unhandled error would otherwise vanish: the
 * window stays up, half-dead, with no clue why. Log it (file sink included) and
 * show it once.
 */
let fatalReported = false;

function reportFatal(kind: string, error: unknown): void {
  log.error(`${kind}:`, error);

  if (fatalReported || !app.isReady()) {
    return;
  }
  fatalReported = true;

  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  const logPath = logFilePath();
  dialog
    .showMessageBox({
      buttons: ["Ignore", "Quit"],
      cancelId: 0,
      defaultId: 0,
      detail: `${detail}${logPath === null ? "" : `\n\nLog: ${logPath}`}`,
      message: `AgentForge hit an unexpected error (${kind})`,
      type: "error",
    })
    .then(({ response }) => {
      fatalReported = false;
      if (response === 1) {
        void requestQuit();
      }
    })
    .catch(() => {
      fatalReported = false;
    });
}

process.on("uncaughtException", (error) => reportFatal("uncaughtException", error));
process.on("unhandledRejection", (reason) => reportFatal("unhandledRejection", reason));

// ─── Shutdown ─────────────────────────────────────────────────────────────────

/**
 * Teardown state machine.
 *
 * This is what stops orphaned agents, PTYs and git processes. Electron's default
 * quit does not wait for anything, so a plain Cmd+Q would kill the local server before
 * it reaped its agents. `before-quit` is the only hook that can hold the quit open long
 * enough. (Remote servers keep running: they are not this app's to stop.)
 */
type QuitState = "running" | "shutting-down" | "done";
let quitState: QuitState = "running";

async function shutdownBackend(): Promise<void> {
  servers?.stopAll();
  try {
    await localServer?.stop();
  } catch (error) {
    // A failed teardown must not wedge quit — the user asked to leave.
    log.error("local server shutdown failed:", error);
  }
}

app.on("before-quit", (event) => {
  if (quitState === "done") {
    return;
  }

  // Re-entry guard: `before-quit` fires again for every quit attempt, and the
  // second one would kick off a parallel teardown mid-flight.
  event.preventDefault();
  if (quitState === "shutting-down") {
    log.info("shutdown already in progress");
    return;
  }

  quitState = "shutting-down";
  log.info("quitting: stopping the local server");

  void shutdownBackend().then(() => {
    quitState = "done";
    // exit(), not quit(): quit() would re-run before-quit.
    app.exit(0);
  });
});

/** Programmatic quit that still routes through `before-quit`. */
function requestQuit(): void {
  app.quit();
}

// ─── Boot ─────────────────────────────────────────────────────────────────────

function sendClientEvent(event: ClientEvent): void {
  send(IPC_CLIENT_EVENT, event);
}

/**
 * Focus the window and tell the renderer to open a thread.
 *
 * Only called from an OS notification click. Focus first, so the renderer navigates inside
 * a window the user can already see.
 *
 * `webContents.send` before the renderer has loaded is dropped silently, and a notification
 * can fire before the window exists at all (the server starts at step 5, the window at
 * step 7, and a resumed agent can fail immediately). So delivery waits for the load when
 * one is in flight rather than firing into a void.
 */
function focusThread(serverId: string, threadId: string): void {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    // window-all-closed quits, so no window means the app is starting or going away.
    // Nothing to focus and nowhere to route: dropping is the honest outcome.
    log.debug("notification click with no window; ignoring", { threadId });
    return;
  }

  const window = mainWindow;
  showWindow(window);

  const event: ClientEvent = { serverId, threadId, type: "focus-thread" };
  if (window.webContents.isLoading()) {
    window.webContents.once("did-finish-load", () => {
      window.webContents.send(IPC_CLIENT_EVENT, event);
    });
    return;
  }
  window.webContents.send(IPC_CLIENT_EVENT, event);
}

function showWindow(window: BrowserWindow): void {
  if (window.isMinimized()) {
    window.restore();
  }
  window.show();
  window.focus();
}

const runCommand = (command: AppCommand) => sendClientEvent({ command, type: "command" });

let rendererReady = false;
let pendingThreadLink: string | null = null;

const SWIPE_SETTING = "AppleEnableSwipeNavigateWithScrolls";

function swipesBetweenPages(): boolean {
  if (process.platform !== "darwin") return false;
  // Unset means the macOS default, which is on.
  systemPreferences.registerDefaults({ [SWIPE_SETTING]: true });
  return systemPreferences.getUserDefault(SWIPE_SETTING, "boolean");
}

function openWindow(): BrowserWindow {
  rendererReady = false;
  const window = createWindow(openLink);
  // macOS sends this only for three fingers; the renderer recognises two.
  window.on("swipe", (_event, direction) => {
    if (direction === "left") runCommand("back");
    else if (direction === "right") runCommand("forward");
  });
  return window;
}

/** Links can arrive before there is a window: opening one is how the app may be launched. */
function openLink(link: string): void {
  const threadId = parseThreadLink(link);
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    showWindow(mainWindow);
  }
  if (threadId === null) {
    log.warn("ignored a link that is not a thread link");
    return;
  }
  if (rendererReady) {
    sendClientEvent({ threadId, type: "open-thread-link" });
  } else {
    pendingThreadLink = threadId;
  }
}

function takePendingLink(): string | null {
  rendererReady = true;
  const threadId = pendingThreadLink;
  pendingThreadLink = null;
  return threadId;
}

const linkIn = (argv: string[]) => argv.find((arg) => arg.startsWith(`${LINK_SCHEME}://`));

/** Every connected server's threads. A server that fails to answer counts as none. */
async function listAllThreads(): Promise<Thread[]> {
  const lists = await Promise.all(
    (servers?.connected() ?? []).map(
      (connection) => connection.call("threads.list", []).catch(() => []) as Promise<Thread[]>,
    ),
  );
  return lists.flat();
}

let badgeTimer: NodeJS.Timeout | null = null;

/** Coalesces bursts of thread events: each refresh asks every server. */
function scheduleBadgeRefresh(): void {
  if (badgeTimer !== null) {
    return;
  }
  badgeTimer = setTimeout(() => {
    badgeTimer = null;
    // refreshBadge swallows its own errors.
    void refreshBadge(listAllThreads);
  }, 200);
}

/**
 * React to a server event on its way to the renderer.
 *
 * Runs before the window check in `send`: a notification matters *most* when there is no
 * window to receive the renderer copy.
 */
function reactToEvent(serverId: string, event: ServerEvent): void {
  if (event.type === "notification") {
    notifyIfUnfocused(event.notification, mainWindow, (threadId) =>
      focusThread(serverId, threadId),
    );
    return;
  }

  // Anything that can change what is waiting on the user. Notifications deliberately are
  // not in this list: they announce state, they do not change it.
  if (event.type === "thread-updated" || event.type === "threads-sync") {
    scheduleBadgeRefresh();
  }
}

/** The only push path to the renderer. Resolves the window lazily: it may not exist yet. */
function send(channel: string, ...args: unknown[]): void {
  if (mainWindow === null || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) {
    return;
  }
  mainWindow.webContents.send(channel, ...args);
}

/** The folder picker behind "Add project". Sheet-attached to the window when there is one. */
async function pickProjectDirectory(): Promise<string | null> {
  const options: OpenDialogOptions = {
    buttonLabel: "Choose folder",
    defaultPath: app.getPath("home"),
    message: "Choose a Git repository or an empty folder to start a project.",
    properties: ["openDirectory", "createDirectory"],
    title: "Add a project",
  };
  const { canceled, filePaths } =
    mainWindow === null
      ? await dialog.showOpenDialog(options)
      : await dialog.showOpenDialog(mainWindow, options);
  const path = filePaths[0];
  if (canceled || !path) return null;
  const server = requireServers().localServer;
  if (await server.call("projects.prepare", [path, false])) return path;

  const confirm: MessageBoxOptions = {
    type: "question",
    message: "Initialize a Git repository here?",
    detail:
      path +
      "\n\nAgentForge uses Git to review changes and create worktrees. Existing files will stay in place and nothing will be committed.",
    buttons: ["Initialize Git", "Cancel"],
    cancelId: 1,
    defaultId: 0,
  };
  const choice = mainWindow
    ? await dialog.showMessageBox(mainWindow, confirm)
    : await dialog.showMessageBox(confirm);
  if (choice.response !== 0) return null;
  await server.call("projects.prepare", [path, true]);
  return path;
}

async function saveArtifact(
  serverId: string,
  projectId: string,
  id: string,
  revision: number,
): Promise<boolean> {
  const file = (await requireServers()
    .get(serverId)
    .call("artifacts.read", [projectId, id, revision])) as FileArtifactContent;
  // The name comes from an agent (possibly on another server). Only a native
  // dialog chooses the destination. The renderer never supplies a write path.
  const name =
    basename(file.title)
      .replace(/[\\/:*?"<>|]/gu, "_")
      .replace(/^\.+/u, "") || "artifact";
  const options = { title: "Save artifact", defaultPath: join(app.getPath("downloads"), name) };
  const result = mainWindow
    ? await dialog.showSaveDialog(mainWindow, options)
    : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return false;
  await writeFile(result.filePath, file.bytes);
  return true;
}

/**
 * The file picker behind "Attach". The local server shares this disk, so it gets paths; a
 * remote server cannot read them, so each file is uploaded to it instead.
 */
async function pickAttachments(serverId: string): Promise<PromptAttachment[]> {
  const options: OpenDialogOptions = {
    properties: ["openFile", "multiSelections"],
    title: "Attach files",
  };
  const { canceled, filePaths } = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  if (canceled) {
    return [];
  }
  if (serverId === LOCAL_SERVER_ID) {
    return filePaths.map((path) => ({ name: basename(path), path }));
  }
  const server = requireServers().get(serverId);
  const uploads: PromptAttachment[] = [];
  for (const path of filePaths) {
    if ((await stat(path)).size > MAX_ATTACHMENT_BYTES) {
      throw new Error(`${basename(path)} is larger than 25 MB.`);
    }
    const data = await readFile(path);
    // One at a time: each upload is a whole file in one message.
    // oxlint-disable-next-line no-await-in-loop
    uploads.push(
      (await server.call("attachments.upload", [basename(path), data])) as PromptAttachment,
    );
  }
  return uploads;
}

function requireServers(): ServerRegistry {
  if (servers === null) {
    throw new Error("AgentForge is still starting.");
  }
  return servers;
}

function createServers(): ServerRegistry {
  const userData = app.getPath("userData");
  let socketPath: string | null = null;

  const registry = new ServerRegistry(
    userData,
    keychainSecretBox,
    () => {
      if (socketPath === null) {
        throw new Error("The local server has not started.");
      }
      return socketPath;
    },
    {
      onChange: (connection: ServerConnection) => {
        registry.remember(connection);
        sendClientEvent({ servers: registry.list(), type: "servers-updated" });
        scheduleBadgeRefresh();
      },
      onEvent: (serverId, event) => {
        reactToEvent(serverId, event);
        send(IPC_EVENT, serverId, event);
      },
      onPtyData: (serverId, sessionId, data) => send(IPC_PTY_DATA, serverId, sessionId, data),
      onPtyExit: (serverId, sessionId, code) => send(IPC_PTY_EXIT, serverId, sessionId, code),
    },
    (source, target) => sendClientEvent({ type: "route-connected", source, target }),
  );

  localServer = new LocalServer(userData, {
    async fleet(id, input) {
      const remotes = registry.connected().filter((c) => c.kind === "remote");
      if (id === null)
        return Promise.all(
          remotes.map(async (c) => ({
            serverId: c.id,
            name: c.name,
            projects: await c.call("projects.list", []),
          })),
        );
      const target = remotes.find((c) => c.id === id);
      if (!target) throw new Error("Target machine is offline or no longer paired.");
      return target.call("fleet.worker", [input]);
    },
    onCrash: (reason) => log.error("local server crashed; restarting", reason),
    onReady: (path) => {
      socketPath = path;
      registry.localServer.connect();
    },
  });
  return registry;
}

function registerRouting(registry: ServerRegistry): void {
  registerIpc({
    call: (serverId, method, args) => registry.get(serverId).call(method, args),
    client: {
      "artifacts.save": saveArtifact,
      "attachments.pick": pickAttachments,
      "dialogs.pickDirectory": pickProjectDirectory,
      "servers.autoConnect": (enabled?: boolean) => registry.autoConnect(enabled),
      "servers.direct": (a: string, b: string, action: "status" | "connect" | "disconnect") =>
        registry.direct(a, b, action),
      "links.ready": takePendingLink,
      "swipe.enabled": swipesBetweenPages,
      "servers.list": () => registry.list(),
      "servers.pair": (link: string) => registry.pair(link),
      "servers.reconnect": (id: string) => registry.get(id).connect(),
      "servers.remove": (id: string) => {
        registry.remove(id);
        sendClientEvent({ servers: registry.list(), type: "servers-updated" });
      },
    },
    pty: {
      resize: (serverId, sessionId, cols, rows) =>
        registry.get(serverId).ptyResize(sessionId, cols, rows),
      subscribe: (serverId, sessionId) => registry.get(serverId).ptySubscribe(sessionId),
      unsubscribe: (serverId, sessionId) => registry.get(serverId).ptyUnsubscribe(sessionId),
      write: (serverId, sessionId, data) => registry.get(serverId).ptyWrite(sessionId, data),
    },
  });
}

async function boot(): Promise<void> {
  // Step 3 — before anything spawns, and before whenReady so it overlaps with
  // Electron's own startup rather than adding to it.
  await resolveUserPath();

  // Step 4
  await app.whenReady();

  applyCsp();
  if (isDev()) {
    // A packaged app takes its icon from the bundle (build/icon.png); unpackaged, the
    // Dock would show Electron's.
    app.dock?.setIcon(join(app.getAppPath(), "build/icon.png"));
  } else {
    registerAppProtocol();
  }

  const gitError = await assertGit();
  if (gitError !== null) {
    // Nothing works without git — every thread action shells out to it. Fail here
    // with a real message instead of dying later inside a worktree call.
    log.error(gitError);
    await dialog.showMessageBox({
      buttons: ["Quit"],
      detail: gitError,
      message: "git is required",
      type: "error",
    });
    app.exit(1);
    return;
  }

  // Step 5
  servers = createServers();
  await localServer!.start();
  servers.connectRemotes();

  // Step 6 — before the window exists, so the renderer cannot invoke into a void.
  registerRouting(servers);

  // Seed the badge before the window opens. Events only refresh it on state changes, and
  // threads left unread by a previous session would otherwise show 0.
  await refreshBadge(listAllThreads);

  // Step 7
  mainWindow = openWindow();
  buildMenu(runCommand);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  log.info(`AgentForge ready (${isDev() ? "dev" : APP_ORIGIN})`);
}

/**
 * One instance per machine.
 *
 * Each instance starts a server on the same data directory, which has a single SQLite
 * writer and owns the agents it resumes. A second instance's server would refuse to
 * start anyway; focus the existing window instead.
 */
if (!app.requestSingleInstanceLock()) {
  log.info("another instance holds the lock; exiting");
  app.exit(0);
} else {
  if (app.isPackaged) {
    app.setAsDefaultProtocolClient(LINK_SCHEME);
  }
  // macOS delivers links as events; elsewhere they are arguments, to this instance or a second.
  app.on("open-url", (event, link) => {
    event.preventDefault();
    openLink(link);
  });
  const launchLink = linkIn(process.argv);
  if (launchLink) {
    openLink(launchLink);
  }

  app.on("second-instance", (_event, argv) => {
    const link = linkIn(argv);
    if (link) {
      openLink(link);
    } else if (mainWindow !== null) {
      showWindow(mainWindow);
    }
  });

  app.on("window-all-closed", () => {
    // Even on macOS: with no window there is no way to reach the agents this app
    // is supervising, and leaving it alive in the Dock hides live git worktrees
    // and PTYs behind an invisible process.
    requestQuit();
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && servers !== null) {
      mainWindow = openWindow();
      buildMenu(runCommand);
      mainWindow.on("closed", () => {
        mainWindow = null;
      });
    }
  });

  boot().catch((error: unknown) => {
    log.error("startup failed:", error);
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
    const logPath = logFilePath();
    // Startup failure is terminal: there is no usable window to fall back to.
    if (app.isReady()) {
      dialog.showErrorBox(
        "AgentForge failed to start",
        `${detail}${logPath === null ? "" : `\n\nLog: ${logPath}`}`,
      );
    }
    app.exit(1);
  });
}
