/** A thread view side panel. Chat is the main pane and is never a panel. */
export type ThreadPanel = "diff" | "shell" | "tasks" | "initiative";

/** Where a panel docks: the right of the chat (vsplit) or below it (hsplit). */
export type Dock = "right" | "bottom";

export const PANEL_ORDER: readonly ThreadPanel[] = ["initiative", "tasks", "diff", "shell"];

export interface ThreadLayout {
  dockOf: Record<ThreadPanel, Dock>;
  open: ThreadPanel[];
  /** The visible tab of each dock. */
  active: Record<Dock, ThreadPanel | null>;
  /** Share of the thread view a dock takes: width for right, height for bottom. */
  size: Record<Dock, number>;
  /** Whether the metadata box shows beside the chat. */
  metadata: boolean;
}

const LAYOUT_KEY = "agentforge.threadLayout";
const MIN_SIZE = 0.15;
const MAX_SIZE = 0.85;

export const DEFAULT_LAYOUT: ThreadLayout = {
  active: { bottom: null, right: "initiative" },
  dockOf: { diff: "right", initiative: "right", shell: "bottom", tasks: "right" },
  open: ["initiative"],
  metadata: true,
  size: { bottom: 0.35, right: 0.4 },
};

function isPanel(value: unknown): value is ThreadPanel {
  return PANEL_ORDER.includes(value as ThreadPanel);
}

function isDock(value: unknown): value is Dock {
  return value === "right" || value === "bottom";
}

function clampSize(size: unknown, fallback: number): number {
  return typeof size === "number" && Number.isFinite(size)
    ? Math.min(MAX_SIZE, Math.max(MIN_SIZE, size))
    : fallback;
}

/** Rebuild a layout from storage, keeping only fields that still make sense. */
function sanitize(raw: Partial<ThreadLayout>): ThreadLayout {
  const dockOf = { ...DEFAULT_LAYOUT.dockOf };
  for (const panel of PANEL_ORDER) {
    const dock = raw.dockOf?.[panel];
    if (isDock(dock)) {
      dockOf[panel] = dock;
    }
  }
  const open = Array.isArray(raw.open) ? PANEL_ORDER.filter((p) => raw.open?.includes(p)) : [];
  const active = { bottom: null, right: null } as ThreadLayout["active"];
  for (const dock of ["right", "bottom"] as const) {
    const panel = raw.active?.[dock];
    active[dock] = isPanel(panel) && open.includes(panel) && dockOf[panel] === dock ? panel : null;
  }
  return {
    active,
    dockOf,
    metadata: typeof raw.metadata === "boolean" ? raw.metadata : DEFAULT_LAYOUT.metadata,
    open,
    size: {
      bottom: clampSize(raw.size?.bottom, DEFAULT_LAYOUT.size.bottom),
      right: clampSize(raw.size?.right, DEFAULT_LAYOUT.size.right),
    },
  };
}

export function loadThreadLayout(): ThreadLayout {
  try {
    const stored = localStorage.getItem(LAYOUT_KEY);
    return stored ? sanitize(JSON.parse(stored) as Partial<ThreadLayout>) : DEFAULT_LAYOUT;
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function saveThreadLayout(layout: ThreadLayout): void {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // The layout is a convenience; losing it means the default next launch.
  }
}

/** Open panels in a dock, in display order, limited to what the thread offers. */
export function panelsIn(
  layout: ThreadLayout,
  dock: Dock,
  available: readonly ThreadPanel[],
): ThreadPanel[] {
  return PANEL_ORDER.filter(
    (p) => available.includes(p) && layout.open.includes(p) && layout.dockOf[p] === dock,
  );
}

export function showPanel(layout: ThreadLayout, panel: ThreadPanel): ThreadLayout {
  const dock = layout.dockOf[panel];
  return {
    ...layout,
    active: { ...layout.active, [dock]: panel },
    open: layout.open.includes(panel) ? layout.open : [...layout.open, panel],
  };
}

/** The next open panel to show in a dock once `leaving` goes. */
function successor(layout: ThreadLayout, dock: Dock, leaving: ThreadPanel): ThreadPanel | null {
  return (
    PANEL_ORDER.find(
      (p) => p !== leaving && layout.open.includes(p) && layout.dockOf[p] === dock,
    ) ?? null
  );
}

export function closePanel(layout: ThreadLayout, panel: ThreadPanel): ThreadLayout {
  const dock = layout.dockOf[panel];
  return {
    ...layout,
    active:
      layout.active[dock] === panel
        ? { ...layout.active, [dock]: successor(layout, dock, panel) }
        : layout.active,
    open: layout.open.filter((p) => p !== panel),
  };
}

export function togglePanel(layout: ThreadLayout, panel: ThreadPanel): ThreadLayout {
  const dock = layout.dockOf[panel];
  if (!layout.open.includes(panel)) {
    return showPanel(layout, panel);
  }
  // An open panel behind another tab comes forward rather than closing.
  return layout.active[dock] === panel ? closePanel(layout, panel) : showPanel(layout, panel);
}

export function movePanel(layout: ThreadLayout, panel: ThreadPanel, to: Dock): ThreadLayout {
  const from = layout.dockOf[panel];
  if (from === to) {
    return layout;
  }
  return {
    ...layout,
    active: {
      ...layout.active,
      [from]: layout.active[from] === panel ? successor(layout, from, panel) : layout.active[from],
      [to]: panel,
    },
    dockOf: { ...layout.dockOf, [panel]: to },
    open: layout.open.includes(panel) ? layout.open : [...layout.open, panel],
  };
}

export function resizeDock(layout: ThreadLayout, dock: Dock, size: number): ThreadLayout {
  return { ...layout, size: { ...layout.size, [dock]: clampSize(size, layout.size[dock]) } };
}

export function toggleMetadata(layout: ThreadLayout): ThreadLayout {
  return { ...layout, metadata: !layout.metadata };
}
