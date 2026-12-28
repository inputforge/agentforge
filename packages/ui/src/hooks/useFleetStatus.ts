import { useStore } from "../store";
import { useWorkQueue } from "./useWorkQueue";

/** How much of the fleet is waiting on you, running and failed, counted as Home counts it. */
export function useFleetStatus() {
  const threads = useStore((s) => s.threads);
  const { needsYou, userTasks } = useWorkQueue(threads);
  return {
    waiting: needsYou.length + userTasks.length,
    running: threads.filter((thread) => thread.status === "running").length,
    failed: threads.filter((thread) => thread.status === "error").length,
  };
}
