import { PanelLeft, Search, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  ChangeEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent,
  ReactNode,
} from "react";

import { BRIDGE_KEY, type AppCommand } from "@agentforge/common/ipc";
import { useHistoryGestures } from "../../hooks/useHistoryGestures";
import { useWorkspaceHistory } from "../../hooks/useWorkspaceHistory";
import { isPageShortcut, isTypingTarget } from "../../lib/keyboard";
import { isPinned, useStore } from "../../store";
import { SidebarFrame } from "./SidebarFrame";
import { AppBrand } from "./AppBrand";
import { FleetRow } from "./FleetRow";
import { IconButton } from "./IconButton";
import { isSidebarDestination } from "./SidebarSection";

interface AppSidebarProps {
  filter: ReactNode;
  footer: ReactNode;
  children: (query: string) => ReactNode;
}

const COMMAND_KEYS: Record<string, AppCommand> = {
  "[": "back",
  "]": "forward",
  b: "toggle-sidebar",
  k: "search",
  n: "new-thread",
};

function shortcutCommand(event: KeyboardEvent): AppCommand | undefined {
  if ((event.metaKey || event.ctrlKey) && !event.altKey) return COMMAND_KEYS[event.key];
  if (event.key === "/" && isPageShortcut(event)) return "search";
  if (!event.altKey || isTypingTarget(event.target)) return undefined;
  if (event.key === "ArrowLeft") return "back";
  return event.key === "ArrowRight" ? "forward" : undefined;
}

/** Window-level navigation. Sections own their groups, results and actions. */
export function AppSidebar({ filter, footer, children }: AppSidebarProps) {
  const pinned = useStore((s) => isPinned(s.sidebarLayout, "navigation"));
  const expanded = useStore((s) =>
    pinned
      ? s.sidebarLayout.navigationOpen
      : s.sidebarOverlay === "navigation" && !s.isSettingsOpen,
  );
  const toggle = useStore((s) => s.toggleNavigation);
  const { back, forward, canGoBack, canGoForward } = useWorkspaceHistory();
  const destination = useStore(
    (s) => s.activeThreadId ?? s.activeOutput?.id ?? s.selectedProjectId,
  );
  const [search, setSearch] = useState("");
  const query = search.trim();
  const sections = useMemo(() => children(query), [children, query]);
  const field = useRef<HTMLInputElement>(null);
  const nav = useRef<HTMLElement>(null);
  const focusOnExpand = useRef(false);
  const updateSearch = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setSearch(event.target.value);
  }, []);
  const clearSearch = useCallback(() => {
    setSearch("");
    field.current?.focus();
  }, []);
  const onNavigate = useCallback((event: MouseEvent) => {
    if (isSidebarDestination(event.target)) setSearch("");
  }, []);
  const focusSearch = useCallback(() => {
    if (expanded) field.current?.select();
    else {
      focusOnExpand.current = true;
      toggle();
    }
  }, [expanded, toggle]);
  useLayoutEffect(() => {
    if (expanded && focusOnExpand.current) {
      focusOnExpand.current = false;
      field.current?.select();
    }
  }, [expanded]);

  useLayoutEffect(() => {
    if (!expanded || query || !destination) return;
    // Disclosure can change during this commit. Reveal the row after its
    // ancestors have opened, without pulling focus away from the workspace.
    const frame = requestAnimationFrame(() => {
      nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, query, destination]);

  const run = useCallback(
    (command: AppCommand) => {
      const state = useStore.getState();
      if (
        (state.isSettingsOpen && (command !== "toggle-sidebar" || pinned)) ||
        state.isAddProjectOpen ||
        state.isArchiveOpen ||
        state.shellProjectId ||
        document.querySelector('[data-popover-layer], [aria-modal="true"]') ||
        document.activeElement?.closest(".xterm")
      )
        return false;
      switch (command) {
        case "back":
          if (!canGoBack) return false;
          back();
          break;
        case "forward":
          if (!canGoForward) return false;
          forward();
          break;
        case "new-thread":
          if (!state.projects.length) return false;
          state.openNewThread({ projectId: state.selectedProjectId ?? undefined });
          break;
        case "fleet":
          state.openSystemChat();
          break;
        case "search":
          focusSearch();
          break;
        case "toggle-sidebar":
          toggle();
          break;
      }
      return true;
    },
    [back, forward, canGoBack, canGoForward, focusSearch, pinned, toggle],
  );

  useHistoryGestures(run);

  useEffect(
    () =>
      window[BRIDGE_KEY].onClientEvent((event) => {
        if (event.type === "command") run(event.command);
      }),
    [run],
  );

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.shiftKey) return;
      const command = shortcutCommand(event);
      if (command && run(command)) event.preventDefault();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [run]);

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.nativeEvent.isComposing ||
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey
      )
        return;
      const target = event.target as HTMLElement;
      const input = target === field.current;
      if (!input && !target.hasAttribute("data-sidebar-item")) return;
      if (event.key === "Escape") {
        if (!search && !pinned) return;
        if (!input || search) clearSearch();
        else field.current?.blur();
        event.preventDefault();
        return;
      }
      if (!["ArrowUp", "ArrowDown", "Enter"].includes(event.key)) return;
      const rows = Array.from(
        nav.current?.querySelectorAll<HTMLButtonElement>("button[data-sidebar-item]") ?? [],
      ).filter((row) => row.getClientRects().length > 0);
      if (event.key === "Enter") {
        if (input && query) {
          event.preventDefault();
          rows[0]?.focus();
          rows[0]?.click();
        }
        return;
      }
      event.preventDefault();
      const index = rows.findIndex((row) => row === target);
      const next = event.key === "ArrowDown" ? index + 1 : input ? rows.length - 1 : index - 1;
      (rows[next] ?? field.current)?.focus();
    },
    [query, search, clearSearch, pinned],
  );

  return (
    <SidebarFrame
      label="Sidebar"
      expanded={expanded}
      overlay={!pinned}
      titleBar={
        <>
          <IconButton
            icon={PanelLeft}
            expanded={expanded}
            label={expanded ? "Hide sidebar" : "Show sidebar"}
            onClick={toggle}
          />
          {expanded && <AppBrand />}
        </>
      }
      onKeyDown={onKeyDown}
    >
      <FleetRow />
      <div className="flex h-9 shrink-0 items-center gap-1 border-y border-line pr-2 text-fg-muted hover:bg-hover has-[input:focus]:bg-hover has-[input:focus]:edge-b-accent">
        <div className="flex h-full min-w-0 flex-1 items-center gap-2 pr-2 pl-4">
          <label htmlFor="sidebar-search" className="flex w-5 shrink-0 justify-center">
            <Search size={16} />
          </label>
          <input
            id="sidebar-search"
            ref={field}
            aria-label="Search sidebar"
            placeholder="Find or start a thread"
            aria-keyshortcuts="Meta+K Control+K /"
            title="Search sidebar (⌘K or Ctrl+K)"
            value={search}
            className="h-full min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-muted"
            onChange={updateSearch}
          />
          {search && (
            <button
              type="button"
              title="Clear search"
              aria-label="Clear search"
              className="shrink-0 text-fg-muted hover:text-fg"
              onClick={clearSearch}
            >
              <X size={12} />
            </button>
          )}
        </div>
        {filter}
      </div>
      <nav
        ref={nav}
        aria-label="Workspace"
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-2"
        onClick={search ? onNavigate : undefined}
      >
        {sections}
      </nav>
      {footer}
    </SidebarFrame>
  );
}
