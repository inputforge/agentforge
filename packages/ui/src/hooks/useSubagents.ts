import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useStore } from "../store";
import type { ProjectThread, Subagent } from "../types";

/** Disposable runs have a transcript but no sidebar row. Include closed runs after a reconnect. */
export function useSubagents(thread?: ProjectThread) {
  const parentId = thread?.id;
  const version = useStore((s) => (parentId ? s.delegationVersions[parentId] : undefined));
  // Only the owning server's full sync (archive, restore, reconnect) or a
  // delegation event invalidates the runs. Ordinary thread updates leave both alone.
  const archived = useStore((s) =>
    thread ? s.threadsByServer[s.serverOfProject[thread.projectId]]?.archived : undefined,
  );
  const refresh = useStore((s) => s.refreshDelegations);
  const retry = useCallback(() => {
    if (parentId) refresh(parentId);
  }, [refresh, parentId]);
  const [state, setState] = useState<{ parentId: string; items?: Subagent[]; error?: string }>();
  useEffect(() => {
    if (!parentId) return;
    let current = true;
    void api.threads.delegations(parentId).then(
      (items) => {
        if (current) setState({ parentId, items });
      },
      (error: Error) => {
        if (current) setState({ parentId, error: error.message });
      },
    );
    return () => {
      current = false;
    };
  }, [parentId, version, archived]);
  return { ...(state?.parentId === parentId ? state : undefined), retry };
}
