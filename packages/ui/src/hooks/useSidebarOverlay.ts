import { useLayoutEffect } from "react";
import type { RefObject } from "react";

import { useStore } from "../store";
import type { Sidebar } from "../store";

const layer = '[data-popover-layer], [aria-modal="true"]';

/** A non-modal sidebar leaves the workspace live. An outside press still reaches its target. */
export function useSidebarOverlay(
  ref: RefObject<HTMLElement | null>,
  side: Sidebar,
  open: boolean,
) {
  const dismiss = useStore((s) => s.dismissSidebar);
  useLayoutEffect(() => {
    const region = ref.current;
    if (!open || !region) return;
    const previous = document.activeElement;
    const triggerSelector = `[aria-controls="${region.id}"]`;
    if (!region.contains(previous)) {
      const initial =
        region.querySelector<HTMLElement>('button[aria-pressed="true"]') ??
        region.querySelector<HTMLElement>("button");
      initial?.focus({ preventScroll: true });
    }

    function onOutside(event: Event) {
      const target = event.target;
      if (!(target instanceof Element) || region?.contains(target) || target.closest(layer)) return;
      // The trigger also toggles the sidebar. Closing it here would reopen it on click.
      if (side === "right" && target.closest(triggerSelector)) return;
      if (useStore.getState().sidebarOverlay === side) dismiss();
    }

    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        document.querySelector(layer) ||
        document.activeElement?.closest(".xterm")
      )
        return;
      event.preventDefault();
      const trigger =
        side === "right"
          ? document.querySelector<HTMLElement>(`${triggerSelector}[aria-pressed="true"]`)
          : region?.querySelector<HTMLElement>("button");
      const restore =
        previous instanceof HTMLElement &&
        previous !== document.body &&
        previous.checkVisibility({ visibilityProperty: true }) &&
        !previous.closest("[inert]") &&
        !region?.contains(previous)
          ? previous
          : trigger;
      dismiss();
      restore?.focus({ preventScroll: true });
    }

    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("focusin", onOutside, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("focusin", onOutside, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [dismiss, open, ref, side]);
}
