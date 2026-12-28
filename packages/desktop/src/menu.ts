/**
 * Application menu.
 *
 * Not cosmetic on macOS: without an Edit menu, the standard Cmd+C/V/X/A/Z
 * accelerators do not reach the renderer at all, which would break copy/paste in
 * the xterm terminals and every text input in the app. Role-based items give us
 * the OS-native behaviour for free.
 */

import { app, Menu, shell, type MenuItemConstructorOptions } from "electron";

import type { AppCommand } from "@agentforge/common/ipc";
import { logFilePath } from "./logger.ts";

const isMac = process.platform === "darwin";

type RunCommand = (command: AppCommand) => void;

/** Elsewhere than macOS the accelerator is only shown: Ctrl+K and Ctrl+[ belong to a focused shell. */
function command(
  run: RunCommand,
  name: AppCommand,
  label: string,
  accelerator?: string,
): MenuItemConstructorOptions {
  return { accelerator, click: () => run(name), id: name, label, registerAccelerator: isMac };
}

function goMenu(run: RunCommand): MenuItemConstructorOptions {
  return {
    label: "Go",
    submenu: [
      command(run, "back", "Back", "CmdOrCtrl+["),
      command(run, "forward", "Forward", "CmdOrCtrl+]"),
      { type: "separator" },
      command(run, "fleet", "Fleet"),
      command(run, "search", "Find Thread or File", "CmdOrCtrl+K"),
    ],
  };
}

function appMenu(): MenuItemConstructorOptions[] {
  if (!isMac) {
    return [];
  }
  return [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
  ];
}

function fileMenu(run: RunCommand): MenuItemConstructorOptions {
  return {
    label: "File",
    submenu: [
      command(run, "new-thread", "New Thread", "CmdOrCtrl+N"),
      { type: "separator" },
      isMac ? { role: "close" } : { role: "quit" },
    ],
  };
}

function editMenu(): MenuItemConstructorOptions {
  return {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      ...(isMac
        ? ([{ role: "pasteAndMatchStyle" }, { role: "delete" }, { role: "selectAll" }] as const)
        : ([{ role: "delete" }, { type: "separator" }, { role: "selectAll" }] as const)),
    ],
  };
}

function viewMenu(run: RunCommand): MenuItemConstructorOptions {
  return {
    label: "View",
    submenu: [
      command(run, "toggle-sidebar", "Toggle Sidebar", "CmdOrCtrl+B"),
      { type: "separator" },
      { role: "reload" },
      { role: "forceReload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  };
}

function windowMenu(): MenuItemConstructorOptions {
  return {
    label: "Window",
    submenu: [
      { role: "minimize" },
      { role: "zoom" },
      ...(isMac
        ? ([
            { type: "separator" },
            { role: "front" },
            { type: "separator" },
            { role: "window" },
          ] as const)
        : ([{ role: "close" }] as const)),
    ],
  };
}

function helpMenu(): MenuItemConstructorOptions {
  return {
    role: "help",
    submenu: [
      {
        click: () => {
          const path = logFilePath();
          if (path !== null) {
            // Reveal rather than open: the default handler for .log is unpredictable.
            shell.showItemInFolder(path);
          }
        },
        label: "Show Logs",
      },
    ],
  };
}

export function buildMenu(run: RunCommand): void {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...appMenu(),
      fileMenu(run),
      editMenu(),
      viewMenu(run),
      goMenu(run),
      windowMenu(),
      helpMenu(),
    ]),
  );
}
