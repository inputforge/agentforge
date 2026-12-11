import { clsx } from "clsx";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback } from "react";

import { useStore } from "../store";
import { IconButton } from "./layout/IconButton";
import type { AppNotification, NotificationType } from "../types";

const TYPE_META: Record<NotificationType, { Icon: LucideIcon; iconColor: string }> = {
  "agent-done": {
    Icon: CheckCircle2,
    iconColor: "text-success",
  },
  error: {
    Icon: AlertCircle,
    iconColor: "text-danger",
  },
  info: {
    Icon: Info,
    iconColor: "text-running",
  },
  "rebase-conflict": {
    Icon: AlertTriangle,
    iconColor: "text-danger",
  },
};

interface NotificationItemProps {
  n: AppNotification;
  onDismiss: (id: string) => void;
  onOpenThread: (threadId: string, notifId: string) => void;
}

function NotificationItem({ n, onDismiss, onOpenThread }: NotificationItemProps) {
  const meta = TYPE_META[n.type];

  const handleDismiss = useCallback(() => onDismiss(n.id), [n.id, onDismiss]);
  const handleOpenThread = useCallback(
    () => onOpenThread(n.threadId!, n.id),
    [n.id, n.threadId, onOpenThread],
  );

  return (
    <div className="flex items-start gap-3 rounded-lg border border-line bg-overlay p-3 shadow-overlay animate-fade-in">
      <meta.Icon
        size={16}
        className={clsx("flex-shrink-0 mt-1", meta.iconColor)}
        strokeWidth={1.5}
      />
      <div className="flex-1 min-w-0">
        <p className="text-fg text-sm">{n.message}</p>
        {n.threadId && (
          <div className="flex gap-2 mt-2">
            <button className="text-accent text-sm hover:underline" onClick={handleOpenThread}>
              Open →
            </button>
          </div>
        )}
      </div>
      <IconButton icon={X} label="Dismiss" onClick={handleDismiss} />
    </div>
  );
}

export function NotificationToast() {
  const notifications = useStore((s) => s.notifications);
  const dismissNotification = useStore((s) => s.dismissNotification);
  const openThread = useStore((s) => s.openThread);

  const handleOpenThread = useCallback(
    (threadId: string, notifId: string) => {
      openThread(threadId);
      dismissNotification(notifId);
    },
    [openThread, dismissNotification],
  );

  if (notifications.length === 0) {
    return null;
  }

  return (
    <div className="fixed bottom-4 right-4 flex flex-col gap-2 z-50 max-w-sm w-full">
      {notifications.map((n) => (
        <NotificationItem
          key={n.id}
          n={n}
          onDismiss={dismissNotification}
          onOpenThread={handleOpenThread}
        />
      ))}
    </div>
  );
}
