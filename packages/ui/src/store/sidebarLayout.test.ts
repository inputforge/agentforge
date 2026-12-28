import { afterEach, describe, expect, it, vi } from "vitest";
import { isPinned, loadSidebarLayout, saveSidebarLayout, setPin } from "./sidebarLayout";

const PINS_KEY = "agentforge.sidebar.pins";

function preferences() {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  return values;
}

afterEach(() => vi.unstubAllGlobals());

describe("sidebar preferences", () => {
  it("pins both sides by default and keeps each choice across a restart", () => {
    preferences();
    const initial = loadSidebarLayout("wide");
    expect(initial.pins).toEqual({ navigation: true, right: true });
    saveSidebarLayout(setPin(initial, "right", false));
    const restarted = loadSidebarLayout("wide");
    expect(isPinned(restarted, "navigation")).toBe(true);
    expect(isPinned(restarted, "right")).toBe(false);
  });

  it("floats both sides in a compact window and restores the choices on widening", () => {
    preferences();
    const compact = setPin(loadSidebarLayout("compact"), "right", false);
    expect(isPinned(compact, "navigation")).toBe(false);
    expect(isPinned(compact, "right")).toBe(false);
    const wide = { ...compact, size: "wide" as const };
    expect(isPinned(wide, "navigation")).toBe(true);
    expect(isPinned(wide, "right")).toBe(false);
  });

  it("restores folded docked navigation until it is pinned again", () => {
    const values = preferences();
    values.set("agentforge.sidebar.navigation", "closed");
    const layout = loadSidebarLayout("wide");
    expect(setPin(layout, "right", true).navigationOpen).toBe(false);
    expect(setPin(layout, "navigation", true).navigationOpen).toBe(true);
  });

  it("uses defaults for invalid or unavailable preferences", () => {
    const values = preferences();
    values.set(PINS_KEY, JSON.stringify({ navigation: false, right: "false" }));
    expect(loadSidebarLayout("wide").pins).toEqual({ navigation: false, right: true });
    values.set(PINS_KEY, "{");
    expect(loadSidebarLayout("wide").pins).toEqual({ navigation: true, right: true });
    vi.stubGlobal("localStorage", undefined);
    const layout = loadSidebarLayout("wide");
    expect(isPinned(layout, "navigation")).toBe(true);
    expect(() => saveSidebarLayout(layout)).not.toThrow();
  });
});
