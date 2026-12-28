import { clsx } from "clsx";
import { House } from "lucide-react";

import { useFleetStatus } from "../../hooks/useFleetStatus";
import { useStore } from "../../store";

/** Opens the overview across projects, and says what it holds. A count of zero is left out. */
export function FleetRow() {
  const open = useStore((s) => s.openSystemChat);
  const active = useStore((s) => !s.selectedProjectId && !s.activeThreadId && !s.newThreadPreset);
  const { waiting, running, failed } = useFleetStatus();
  const counts = [
    { count: waiting, dot: "status-dot-waiting", label: "waiting on you" },
    { count: running, dot: "status-dot-running", label: "running" },
    { count: failed, dot: "status-dot-error", label: "failed" },
  ].filter(({ count }) => count > 0);
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      title="Open Fleet"
      onClick={open}
      className={clsx(
        "sidebar-row shrink-0 pl-4",
        active ? "bg-fg/10 text-fg-strong" : "text-fg-muted hover:bg-hover hover:text-fg",
      )}
    >
      <span className="flex w-5 shrink-0 justify-center">
        <House size={16} />
      </span>
      <span className="flex-1">Fleet</span>
      {counts.map(({ count, dot, label }) => (
        <span
          key={label}
          title={`${count} ${label}`}
          className="flex items-center gap-1 text-xs text-fg-muted"
        >
          <span className={dot} />
          {count}
          <span className="sr-only">{label}</span>
        </span>
      ))}
    </button>
  );
}
