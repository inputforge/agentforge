import { CircleCheck, CircleDashed, CirclePlay } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { NotificationPayload, TaskStatus } from "@agentforge/common/types";

/**
 * A backend `NotificationPayload` after the store has stamped it with an id and
 * a receipt timestamp.
 */
export interface AppNotification extends NotificationPayload {
  id: string;
  timestamp: number;
}

export const TASK_COLUMNS: TaskStatus[] = ["todo", "in_progress", "done"];

export const TASK_COLUMN_META: Record<
  TaskStatus,
  { label: string; color: string; icon: LucideIcon }
> = {
  done: { color: "text-success", icon: CircleCheck, label: "Done" },
  in_progress: { color: "text-running", icon: CirclePlay, label: "In progress" },
  todo: { color: "text-fg-muted", icon: CircleDashed, label: "Todo" },
};
