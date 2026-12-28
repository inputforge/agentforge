import type { ReactNode } from "react";

/**
 * An empty pane or panel: what is missing, what puts something here, and at most one action
 * (DESIGN.md: Empty states). An empty section inside a pane is left out instead.
 */
export function EmptyState({
  title,
  hint,
  action,
  onRetry,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 px-4 py-8 text-center">
      <p className="text-sm font-medium text-fg-strong">{title}</p>
      {hint && <p className="max-w-80 text-sm text-fg-muted">{hint}</p>}
      {onRetry ? (
        <button type="button" className="btn-secondary mt-3" onClick={onRetry}>
          Try again
        </button>
      ) : (
        action && <div className="mt-3">{action}</div>
      )}
    </div>
  );
}
