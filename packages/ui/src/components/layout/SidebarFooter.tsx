import { Archive, Settings } from "lucide-react";
import type { Ref } from "react";

import { selectSelectedProject, useStore } from "../../store";
import { IconButton } from "./IconButton";

export function SidebarFooter({
  settingsButton,
  archiveButton,
}: {
  settingsButton: Ref<HTMLButtonElement>;
  archiveButton: Ref<HTMLButtonElement>;
}) {
  const project = useStore(selectSelectedProject);
  const count = useStore((s) =>
    s.selectedProjectId === null
      ? s.archivedThreads.length
      : s.archivedThreads.filter((t) => t.projectId === s.selectedProjectId).length,
  );
  const openArchive = useStore((s) => s.openArchive);
  const openSettings = useStore((s) => s.openSettings);
  return (
    <div className="flex h-9 items-center border-t border-line pr-2">
      <button
        ref={archiveButton}
        type="button"
        aria-label="Archived threads"
        title={project ? `Archived threads in ${project.name}` : "Archived threads in all projects"}
        onClick={openArchive}
        className="sidebar-row pl-4 text-fg-muted hover:bg-hover hover:text-fg"
      >
        <span className="flex w-5 justify-center">
          <Archive size={16} />
        </span>
        <span className="flex-1">Archived</span>
        <span className="text-xs text-fg-faint">{count}</span>
      </button>
      <IconButton
        icon={Settings}
        label="Settings"
        onClick={openSettings}
        buttonRef={settingsButton}
      />
    </div>
  );
}
