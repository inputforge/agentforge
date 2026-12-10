import { useCallback } from "react";

import { useStore } from "../../store";
import type { Project } from "../../types";
import { ProjectDocEditor } from "./ProjectDocEditor";

/** One project document, opened from the sidebar. */
export function ProjectDocPage({ project, docId }: { project: Project; docId: string }) {
  const doc = useStore((s) => s.docsByProject[project.id]?.find((item) => item.id === docId));
  const upsertDoc = useStore((s) => s.upsertDoc);
  const selectProject = useStore((s) => s.selectProject);
  const back = useCallback(() => selectProject(project.id), [selectProject, project.id]);

  return doc ? (
    <ProjectDocEditor
      key={doc.id}
      summary={doc}
      onSave={upsertDoc}
      onBack={back}
      backLabel={`Back to ${project.name}`}
    />
  ) : (
    <p className="m-auto px-4 text-sm text-fg-muted">Loading the document…</p>
  );
}
