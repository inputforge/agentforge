export type Sidebar = "navigation" | "right";
export type SidebarSize = "compact" | "wide";
type Pins = Record<Sidebar, boolean>;

export interface SidebarLayout {
  size: SidebarSize;
  /** Which sidebars dock in a wide window. A compact one always floats both. */
  pins: Pins;
  /** Disclosure of the pinned workspace navigation. Floating panels always start closed. */
  navigationOpen: boolean;
}

export const COMPACT_WINDOW = "(width < 1080px)";
const PINS_KEY = "agentforge.sidebar.pins";
const NAVIGATION_KEY = "agentforge.sidebar.navigation";

export function loadSidebarLayout(size: SidebarSize): SidebarLayout {
  const pins: Pins = { navigation: true, right: true };
  let navigationOpen = true;
  try {
    navigationOpen = localStorage.getItem(NAVIGATION_KEY) !== "closed";
    const saved = JSON.parse(localStorage.getItem(PINS_KEY) ?? "{}");
    for (const side of ["navigation", "right"] as const) {
      const value = saved?.[side];
      if (typeof value === "boolean") pins[side] = value;
    }
  } catch {
    // Preferences are optional.
  }
  return { size, pins, navigationOpen };
}

export function saveSidebarLayout({ pins, navigationOpen }: SidebarLayout) {
  try {
    localStorage.setItem(PINS_KEY, JSON.stringify(pins));
    localStorage.setItem(NAVIGATION_KEY, navigationOpen ? "open" : "closed");
  } catch {
    // Keep the current choices for this session.
  }
}

export function isPinned(layout: SidebarLayout, side: Sidebar) {
  return layout.size === "wide" && layout.pins[side];
}

export function setPin(layout: SidebarLayout, side: Sidebar, pinned: boolean): SidebarLayout {
  return {
    ...layout,
    pins: { ...layout.pins, [side]: pinned },
    navigationOpen: (side === "navigation" && pinned) || layout.navigationOpen,
  };
}
