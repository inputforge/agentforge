import { clsx } from "clsx";
import type { MouseEvent, ReactNode } from "react";

import { RelativeTime } from "../ui/RelativeTime";

const INDENTS = ["pl-4", "pl-8", "pl-12"];

/** One destination in a section. The leading slot stays aligned when empty, e.g.
 * when an idle thread starts running. The shell navigates these buttons by key. */
export function SidebarItem({
  label,
  title,
  active,
  children,
  detail,
  status,
  updatedAt,
  depth = 0,
  emphasis,
  onOpen,
  action,
  onContextMenu,
}: {
  label: string;
  title: string;
  active: boolean;
  children?: ReactNode;
  detail?: string;
  status?: string;
  updatedAt?: number;
  depth?: number;
  emphasis?: boolean;
  onOpen: () => void;
  action?: ReactNode;
  onContextMenu?: (event: MouseEvent) => void;
}) {
  return (
    <div
      className="group/row relative"
      onContextMenu={(event) => {
        if (event.currentTarget.contains(event.target as Node)) onContextMenu?.(event);
      }}
    >
      <button
        type="button"
        data-sidebar-item=""
        aria-current={active ? "page" : undefined}
        className={clsx(
          "sidebar-row",
          action &&
            "group-hover/row:pr-22 group-has-aria-expanded/row:pr-22 group-has-[:focus-visible]/row:pr-22",
          detail && "h-12",
          INDENTS[Math.min(depth, INDENTS.length - 1)],
          active
            ? "bg-fg/10 text-fg-strong"
            : "text-fg-muted group-hover/row:bg-hover group-hover/row:text-fg",
        )}
        onClick={onOpen}
        title={title}
      >
        <span className="flex w-5 shrink-0 items-center justify-center">{children}</span>
        <span className="min-w-0 flex-1">
          <span className={clsx("block truncate", emphasis && "font-medium text-fg-strong")}>
            {label}
          </span>
          {detail && <span className="block truncate text-xs text-fg-muted">{detail}</span>}
        </span>
        {status && <span className="sr-only">{status}</span>}
        {updatedAt !== undefined && (
          <span
            className={clsx(
              "shrink-0 text-xs text-fg-faint",
              action &&
                "group-hover/row:hidden group-has-aria-expanded/row:hidden group-has-[:focus-visible]/row:hidden",
            )}
          >
            <RelativeTime at={updatedAt} />
          </span>
        )}
      </button>
      {action && (
        <div className="absolute inset-y-0 right-3 flex items-center opacity-0 [&>button]:size-6 group-hover/row:opacity-100 group-has-aria-expanded/row:opacity-100 group-has-[:focus-visible]/row:opacity-100">
          {action}
        </div>
      )}
    </div>
  );
}
