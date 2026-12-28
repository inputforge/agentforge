import { useFleetStatus } from "../../hooks/useFleetStatus";
import { AppMark } from "./AppMark";

/** Names the window beside the traffic lights. Not a control, so it stays part of the drag region. */
export function AppBrand() {
  const { waiting, running } = useFleetStatus();
  return (
    <div className="flex ml-1 min-w-0 flex-1 items-center gap-1">
      <AppMark state={waiting > 0 ? "waiting" : running > 0 ? "running" : "idle"} />
      <span className="app-name truncate font-semibold text-fg-strong">AgentForge</span>
    </div>
  );
}
