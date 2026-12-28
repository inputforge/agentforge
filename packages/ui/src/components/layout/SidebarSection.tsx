import { clsx } from "clsx";
import { ChevronRight } from "lucide-react";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";

export function isSidebarDestination(target: EventTarget) {
  return target instanceof Element && !!target.closest("[data-sidebar-item], [data-sidebar-group]");
}

/** Each group owns its disclosure. Searching can reveal it temporarily without
 * rewriting the saved preference. New destinations reveal their ancestors. */
export function useSidebarDisclosure(id: string, destination?: string, initiallyOpen = true) {
  const key = `agentforge.sidebar.${id}`;
  const [expanded, setExpanded] = useState(() => {
    try {
      const saved = localStorage.getItem(key);
      return saved === null ? initiallyOpen : saved === "open";
    } catch {
      return initiallyOpen;
    }
  });
  const change = useCallback(
    (open: boolean) => {
      setExpanded(open);
      try {
        localStorage.setItem(key, open ? "open" : "closed");
      } catch {
        // Disclosure still works if preferences cannot be saved.
      }
    },
    [key],
  );
  const previous = useRef(destination);
  useLayoutEffect(() => {
    if (destination && previous.current !== destination) change(true);
    previous.current = destination;
  }, [destination, change]);
  const toggle = useCallback(() => change(!expanded), [change, expanded]);
  // Picking the current page again from search does not change the destination.
  // Expand only its enclosing groups, leaving dismissed searches untouched.
  const reveal = useCallback(
    (event: MouseEvent) => {
      if (isSidebarDestination(event.target)) change(true);
    },
    [change],
  );
  return { expanded, toggle, change, onNavigate: expanded ? undefined : reveal };
}

export function SidebarSection({
  id,
  title,
  children,
  destination,
  count,
}: {
  id: string;
  title: string;
  children: ReactNode;
  destination?: string;
  count: number;
}) {
  const contentId = useId();
  const { expanded, toggle, onNavigate } = useSidebarDisclosure(id, destination);
  return (
    <section aria-label={title} className="mb-3">
      <div className="flex h-8 items-center px-4">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1 rounded text-xs font-medium text-fg-muted hover:text-fg"
          aria-controls={contentId}
          aria-expanded={expanded}
          aria-label={title}
          onClick={toggle}
        >
          {title}
          {!expanded && <span className="text-fg-faint">{count}</span>}
          <ChevronRight size={12} className={clsx(expanded && "rotate-90")} />
        </button>
      </div>
      <div id={contentId} hidden={!expanded} onClick={onNavigate}>
        {children}
      </div>
    </section>
  );
}

export function SidebarFold({
  id,
  label,
  icon: Icon,
  count,
  destination,
  searching,
  children,
}: {
  id: string;
  label: string;
  icon: LucideIcon;
  count: number;
  destination?: string;
  searching: boolean;
  children: ReactNode;
}) {
  const { expanded, toggle, onNavigate } = useSidebarDisclosure(id, destination, false);
  const open = searching || expanded;
  if (count === 0) return null;
  return (
    <>
      {!searching && (
        <button
          type="button"
          className="sidebar-row pl-4 text-fg-muted hover:bg-hover hover:text-fg"
          onClick={toggle}
          aria-expanded={open}
        >
          <span className="flex w-5 justify-center">
            <Icon size={16} className="text-fg-faint" />
          </span>
          <span className="flex-1">{label}</span>
          <span className="text-xs text-fg-faint">{count}</span>
          <ChevronRight size={12} className={clsx("text-fg-faint", open && "rotate-90")} />
        </button>
      )}
      {open && <div onClick={onNavigate}>{children}</div>}
    </>
  );
}
