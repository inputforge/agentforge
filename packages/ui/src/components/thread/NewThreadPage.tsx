import { useCallback } from "react";

import { useStore } from "../../store";
import type { NewThreadPreset } from "../../store";
import type { ProjectThread } from "../../types";
import { NewThreadForm } from "./NewThreadForm";

export function NewThreadPage({ preset }: { preset: NewThreadPreset }) {
  const close = useStore((s) => s.closeNewThread);
  const handleCreated = useCallback(
    (thread: ProjectThread) => {
      const store = useStore.getState();
      if (store.newThreadPreset !== preset) {
        return;
      }
      if (thread.initiative) {
        store.openInitiative(thread.projectId, thread.id);
        return;
      }
      if (store.selectedProjectId !== null && store.selectedProjectId !== thread.projectId) {
        store.selectProject(thread.projectId);
      }
      store.openThread(thread.id);
    },
    [preset],
  );

  return (
    <div className="flex h-full flex-col items-center justify-center-safe overflow-y-auto px-4 py-8">
      <div className="w-full max-w-180">
        <NewThreadForm
          projectId={preset.projectId}
          prompt={preset.prompt}
          planMode={preset.planMode}
          showHeading
          autoFocus
          allowEmpty
          onCreated={handleCreated}
          onEscape={close}
        />
      </div>
    </div>
  );
}
