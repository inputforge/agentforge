import type { ReactNode } from "react";

/** The chat column beside a page's content. */
export function ChatAside({ label, children }: { label: string; children: ReactNode }) {
  return (
    <aside
      aria-label={label}
      className="flex w-[42%] min-w-76 max-w-144 shrink-0 min-h-0 flex-col border-l border-line bg-sidebar"
    >
      {children}
    </aside>
  );
}
