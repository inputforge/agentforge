import { FilePlus, MessageSquarePlus, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";

import { useStore } from "../../store";
import type { Project } from "../../types";
import { ActionMenu } from "../ui/ActionMenu";

function ProjectCommands({ project, close }: { project: Project; close: () => void }) {
  const openNewThread = useStore((s) => s.openNewThread);
  const createDoc = useStore((s) => s.createDoc);
  const removeProject = useStore((s) => s.removeProject);
  const [confirm, setConfirm] = useState(false);
  const newThread = useCallback(() => {
    close();
    openNewThread({ projectId: project.id });
  }, [close, openNewThread, project.id]);
  const newDocument = useCallback(() => {
    close();
    void createDoc(project.id);
  }, [close, createDoc, project.id]);
  const askRemove = useCallback(() => setConfirm(true), []);
  const remove = useCallback(() => {
    close();
    void removeProject(project.id);
  }, [close, removeProject, project.id]);

  if (confirm) {
    return (
      <div className="w-60 p-2">
        <p className="break-words font-medium text-fg-strong">Remove {project.name}?</p>
        <p className="mt-1 text-fg-muted">
          This stops its agents and removes its worktrees, threads and artifacts. The project folder
          stays on disk.
        </p>
        <div className="mt-3 flex justify-end gap-2">
          <button autoFocus type="button" className="btn-ghost" onClick={close}>
            Cancel
          </button>
          <button type="button" className="btn-danger" onClick={remove}>
            Remove project
          </button>
        </div>
      </div>
    );
  }
  return (
    <>
      <button type="button" className="btn-ghost" onClick={newThread}>
        <MessageSquarePlus size={16} /> New thread
      </button>
      <button type="button" className="btn-ghost" onClick={newDocument}>
        <FilePlus size={16} /> New document
      </button>
      <button type="button" className="btn-ghost text-danger" onClick={askRemove}>
        <Trash2 size={16} /> Remove project…
      </button>
    </>
  );
}

export function ProjectActions({ project }: { project: Project }) {
  return (
    <ActionMenu label={`Actions for ${project.name}`}>
      {(close) => <ProjectCommands project={project} close={close} />}
    </ActionMenu>
  );
}
