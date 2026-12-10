import { clsx } from "clsx";

import { useStore } from "../../store";

/**
 * Which project something belongs to. By default only on Home with more
 * than one project to tell apart, since a scoped view already says it in the sidebar.
 */
export function ProjectTag({
  projectId,
  className,
  always = false,
}: {
  projectId: string;
  className?: string;
  /** Show even in a scoped view. */
  always?: boolean;
}) {
  const name = useStore((s) =>
    always || (s.selectedProjectId === null && s.projects.length > 1)
      ? s.projects.find((p) => p.id === projectId)?.name
      : undefined,
  );
  if (!name) {
    return null;
  }
  return (
    <span className={clsx("tag bg-hover text-fg-muted truncate", className)} title={name}>
      {name}
    </span>
  );
}
