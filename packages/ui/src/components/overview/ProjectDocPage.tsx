import { ArrowLeft } from "lucide-react";
import { useCallback } from "react";

import { useOutputBack } from "../../hooks/useOutputBack";
import { useStore } from "../../store";
import type { Project } from "../../types";
import { IconButton } from "../layout/IconButton";
import { PaneBar, PaneHeading, PaneTitle } from "../layout/PaneBar";
import { EmptyState } from "../ui/EmptyState";
import { ProjectDocEditor } from "./ProjectDocEditor";

/** Open the latest document from the sidebar or a pinned revision from a result. */
export function ProjectDocPage({
  project,
  docId,
  revision,
}: {
  project: Project;
  docId: string;
  revision?: number;
}) {
  const docs = useStore((s) => s.docsByProject[project.id]);
  const doc = docs?.find((item) => item.id === docId);
  const upsertDoc = useStore((s) => s.upsertDoc);
  const { back, backLabel } = useOutputBack(project);
  const error = useStore((s) => s.outputErrors[project.id]);
  const fetchOutputs = useStore((s) => s.fetchOutputs);
  const retry = useCallback(() => void fetchOutputs(project.id), [project.id, fetchOutputs]);

  if (doc)
    return (
      <ProjectDocEditor
        key={doc.id}
        summary={doc}
        onSave={upsertDoc}
        onBack={back}
        backLabel={backLabel}
        selectedRevision={revision}
      />
    );
  return (
    <section className="flex h-full flex-col">
      <PaneBar>
        <PaneTitle>
          <IconButton icon={ArrowLeft} label={backLabel} onClick={back} />
          <PaneHeading>Document</PaneHeading>
        </PaneTitle>
      </PaneBar>
      {error || docs ? (
        <EmptyState
          title="Couldn’t open the document"
          hint={error || "The document isn’t available in this project."}
          onRetry={retry}
        />
      ) : (
        <p className="m-auto px-4 text-sm text-fg-muted">Loading the document…</p>
      )}
    </section>
  );
}
