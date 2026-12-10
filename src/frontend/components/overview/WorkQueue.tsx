import { clsx } from "clsx";
import { ArrowUpRight, ChevronRight, MessagesSquare } from "lucide-react";
import { useCallback, useState } from "react";
import type { ReactNode } from "react";

import type { WorkItem, WorkQueueItems } from "../../lib/workItems";
import { useStore } from "../../store";
import { DecisionCard } from "../thread/DecisionCard";
import { AssignmentReview } from "./AssignmentReview";
import { IconButton } from "../layout/IconButton";
import { ProjectTag } from "../projects/ProjectTag";

function WorkItemRow({
  item,
  showProject,
  onSelectCoordinator,
  selected,
  showInitiativeDetails,
}: {
  item: WorkItem;
  showProject: boolean;
  onSelectCoordinator: (coordinatorId: string, assignmentId?: string) => void;
  selected: boolean;
  showInitiativeDetails: boolean;
}) {
  const openThread = useStore((s) => s.openThread);
  const [expanded, setExpanded] = useState(false);
  const { decision } = item;
  // Decisions and worker reports open in place: the row is where they are dealt with.
  const expands = !!decision || !!item.assignmentId;
  const open = useCallback(() => {
    if (expands) {
      setExpanded((value) => !value);
    } else if (item.coordinatorId) {
      onSelectCoordinator(item.coordinatorId, item.assignmentId);
    } else {
      openThread(item.thread.id);
    }
  }, [
    expands,
    item.assignmentId,
    item.coordinatorId,
    item.thread.id,
    onSelectCoordinator,
    openThread,
  ]);
  const openInitiative = useCallback(
    () => openThread(item.thread.id, "initiative"),
    [item.thread.id, openThread],
  );
  const discuss = useCallback(() => {
    if (item.coordinatorId) {
      onSelectCoordinator(item.coordinatorId, item.assignmentId);
    }
  }, [item.assignmentId, item.coordinatorId, onSelectCoordinator]);
  const Icon = expands ? ChevronRight : item.coordinatorId ? MessagesSquare : ArrowUpRight;

  return (
    <li className={clsx("transition-colors", selected ? "bg-selected" : "hover:bg-hover")}>
      <div className="flex">
        <button
          type="button"
          aria-pressed={item.coordinatorId && !expands ? selected : undefined}
          aria-expanded={expands ? expanded : undefined}
          className="group flex min-w-0 flex-1 items-start gap-3 px-4 py-2 text-left"
          onClick={open}
        >
          <Icon
            size={16}
            className={clsx(
              "mt-1 shrink-0 text-fg-faint group-hover:text-accent",
              expands && expanded && "rotate-90",
            )}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="min-w-0 wrap-break-word text-sm font-medium text-fg-strong">
                {item.thread.title}
              </span>
              {showProject && (
                <ProjectTag projectId={item.thread.projectId} className="max-w-28" always />
              )}
            </div>
            {item.detail && !(expands && expanded) && (
              <p className="mt-1 line-clamp-2 text-sm wrap-break-word text-fg-muted">
                {item.detail}
              </p>
            )}
          </div>
          <div className="shrink-0 text-right">
            <div className={clsx("text-xs", item.color)}>{item.label}</div>
            {item.progress && <p className="mt-1 text-xs text-fg-faint">{item.progress}</p>}
          </div>
        </button>
        {showInitiativeDetails && (
          <div className="flex shrink-0 items-start pr-4 pt-1">
            <IconButton
              icon={ArrowUpRight}
              label="Open initiative details"
              onClick={openInitiative}
            />
          </div>
        )}
      </div>
      {expanded && (decision || item.assignmentId) && (
        <div className="pb-2 pl-11 pr-4">
          {decision ? (
            <DecisionCard key={decision.id} decision={decision} threadId={item.thread.id} inline />
          ) : (
            <AssignmentReview worker={item.thread} onDiscuss={discuss} />
          )}
        </div>
      )}
    </li>
  );
}

function WorkSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="section-label flex h-8 items-center px-4">{title}</h2>
      <ul className="divide-y divide-line/60">{children}</ul>
    </section>
  );
}

const SECTIONS = [
  { key: "needsYou", title: "Needs you" },
  { key: "working", title: "Working" },
  { key: "recent", title: "Recent" },
] as const;

/** What needs you, what is working, and what to resume. Empty sections are left out. */
export function WorkQueue({
  items,
  showProject = false,
  coordinatorId,
  assignmentId,
  onSelectCoordinator,
}: {
  items: WorkQueueItems;
  showProject?: boolean;
  coordinatorId?: string;
  assignmentId?: string;
  onSelectCoordinator: (coordinatorId: string, assignmentId?: string) => void;
}) {
  return SECTIONS.filter(({ key }) => items[key].length > 0).map(({ key, title }) => (
    <WorkSection key={key} title={title}>
      {items[key].map((item) => (
        <WorkItemRow
          key={item.thread.id}
          item={item}
          showProject={showProject}
          onSelectCoordinator={onSelectCoordinator}
          showInitiativeDetails={key !== "needsYou" && item.thread.initiative !== null}
          selected={
            !!coordinatorId &&
            item.coordinatorId === coordinatorId &&
            item.assignmentId === assignmentId
          }
        />
      ))}
    </WorkSection>
  ));
}
