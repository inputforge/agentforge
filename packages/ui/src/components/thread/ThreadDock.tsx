import { clsx } from "clsx";
import { PanelBottom, PanelRight } from "lucide-react";
import { useCallback, useLayoutEffect, useRef } from "react";

import { PANELS } from "../../lib/threadPanels";
import { useStore } from "../../store";
import type { Dock, ThreadPanel } from "../../store";
import { IconButton } from "../layout/IconButton";

function DockTab({
  panel,
  active,
  count,
}: {
  panel: ThreadPanel;
  active: boolean;
  count?: number;
}) {
  const showPanel = useStore((s) => s.showPanel);
  const handleClick = useCallback(() => showPanel(panel), [showPanel, panel]);
  const { icon: Icon, label } = PANELS[panel];
  return (
    <button
      className={clsx(
        "flex items-center gap-2 h-8 px-3 text-sm transition-colors flex-shrink-0",
        active ? "text-fg-strong edge-b-accent" : "text-fg-muted hover:text-fg",
      )}
      onClick={handleClick}
    >
      <Icon size={16} />
      {label}
      {count !== undefined && count > 0 && <span className="text-xs text-fg-faint">{count}</span>}
    </button>
  );
}

/** Mounts a panel's long-lived host element, so moving a panel between splits keeps its state. */
function PanelSlot({ host, visible }: { host: HTMLElement; visible: boolean }) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    slot.current?.append(host);
    return () => host.remove();
  }, [host]);
  return <div ref={slot} className={clsx("absolute inset-0", !visible && "invisible")} />;
}

/** One split beside or below the chat: a tab strip of its panels and the visible panel. */
export function ThreadDock({
  dock,
  panels,
  hosts,
  taskCount,
}: {
  dock: Dock;
  panels: ThreadPanel[];
  hosts: Record<ThreadPanel, HTMLElement>;
  taskCount: number;
}) {
  const activeSetting = useStore((s) => s.threadLayout.active[dock]);
  const movePanel = useStore((s) => s.movePanel);
  const active = activeSetting && panels.includes(activeSetting) ? activeSetting : panels[0];
  const other: Dock = dock === "right" ? "bottom" : "right";

  const handleMove = useCallback(() => movePanel(active, other), [movePanel, active, other]);

  return (
    <section
      aria-label={`${dock} split`}
      className="flex flex-col min-w-0 min-h-0 h-full bg-sidebar"
    >
      <div className="flex items-center h-8 pl-1 pr-1 gap-2 border-b border-line bg-sidebar flex-shrink-0">
        <div className="flex flex-1 min-w-0 overflow-x-auto">
          {panels.map((panel) => (
            <DockTab
              key={panel}
              panel={panel}
              active={panel === active}
              count={panel === "tasks" ? taskCount : undefined}
            />
          ))}
        </div>
        <IconButton
          icon={other === "right" ? PanelRight : PanelBottom}
          label={`Move ${PANELS[active].name} to the ${other} split`}
          onClick={handleMove}
        />
      </div>
      <div className="relative flex-1 min-h-0">
        {panels.map((panel) => (
          <PanelSlot key={panel} host={hosts[panel]} visible={panel === active} />
        ))}
      </div>
    </section>
  );
}
