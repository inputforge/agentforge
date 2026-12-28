import { File, FileText, Plus } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";

import type { useSubagents } from "../../hooks/useSubagents";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import type {
  ArtifactReference,
  FileArtifact,
  ProjectDocSummary,
  ProjectThread,
} from "../../types";
import { EmptyState } from "../ui/EmptyState";

/** The link in a completion points to exactly the revision that worker returned. */
export function ResultArtifact({ artifact }: { artifact: ArtifactReference }) {
  const openOutput = useStore((s) => s.openOutput);
  const open = useCallback(
    () => openOutput(artifact, useStore.getState().activeThreadId ?? undefined),
    [artifact, openOutput],
  );
  const Icon = artifact.kind === "document" ? FileText : File;
  return (
    <button
      type="button"
      className="btn-secondary max-w-full"
      title={artifact.title}
      onClick={open}
    >
      <Icon size={16} className="shrink-0" />
      <span className="truncate">{artifact.title}</span>
      <span className="text-xs text-fg-muted">v{artifact.revision}</span>
    </button>
  );
}

function PublishFile({ thread }: { thread: ProjectThread }) {
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const id = useId();
  const diff = useStore((s) => s.diffs[thread.id]);
  const upsertFile = useStore((s) => s.upsertFile);
  const changePath = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setPath(event.target.value);
    setError("");
  }, []);
  const toggle = useCallback(() => {
    setEditing((value) => !value);
    setError("");
  }, []);
  const publish = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (busy || !path) return;
      setBusy(true);
      setError("");
      try {
        const file = await api.artifacts.publish(thread.id, path);
        upsertFile(file);
        setPath("");
        setEditing(false);
      } catch (failure) {
        setError((failure as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [busy, path, thread.id, upsertFile],
  );
  if (!editing)
    return (
      <button type="button" className="btn-ghost" onClick={toggle}>
        <Plus size={16} />
        Publish file
      </button>
    );
  return (
    <form className="flex flex-col gap-2" onSubmit={publish}>
      <label className="text-sm text-fg" htmlFor={id}>
        File in this checkout
      </label>
      <input
        className="field w-full font-mono"
        id={id}
        autoFocus
        autoComplete="off"
        list={`${id}-files`}
        placeholder="reports/findings.md"
        value={path}
        disabled={busy}
        onChange={changePath}
      />
      <datalist id={`${id}-files`}>
        {diff?.files.map((file) => (
          <option key={file.path} value={file.path} />
        ))}
      </datalist>
      <p className="text-xs text-fg-muted">
        Saves a copy in this project. Use a relative path to a file up to 25 MiB.
      </p>
      {error && (
        <p role="alert" className="break-words text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button className="btn-ghost" type="button" onClick={toggle} disabled={busy}>
          Cancel
        </button>
        <button className="btn-primary" type="submit" disabled={busy || !path}>
          {busy ? "Publishing…" : "Publish"}
        </button>
      </div>
    </form>
  );
}

function OutputRow({
  item,
  threadId,
}: {
  item: ProjectDocSummary | FileArtifact;
  threadId: string;
}) {
  const openOutput = useStore((s) => s.openOutput);
  const isFile = "path" in item;
  const Icon = isFile ? File : FileText;
  const open = useCallback(
    () =>
      openOutput(
        { id: item.id, projectId: item.projectId, kind: isFile ? "file" : "document" },
        threadId,
      ),
    [isFile, item, threadId, openOutput],
  );
  return (
    <li className="border-b border-line">
      <button
        type="button"
        onClick={open}
        title={isFile ? item.path : item.title}
        className="flex w-full min-w-0 items-start gap-2 px-4 py-2 text-left text-sm hover:bg-hover"
      >
        <Icon size={16} className="mt-1 shrink-0 text-fg-muted" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-fg-strong">{item.title}</span>
          <span className="block truncate text-xs text-fg-muted">
            {item.author} · {isFile ? item.path : "Document"}
          </span>
        </span>
        <span className="shrink-0 text-xs text-fg-muted">v{item.revision}</span>
      </button>
    </li>
  );
}

export function ThreadArtifacts({
  thread,
  runs,
}: {
  thread: ProjectThread;
  runs: ReturnType<typeof useSubagents>;
}) {
  const files = useStore((s) => s.filesByProject[thread.projectId]);
  const docs = useStore((s) => s.docsByProject[thread.projectId]);
  const error = useStore((s) => s.outputErrors[thread.projectId]);
  const fetchOutputs = useStore((s) => s.fetchOutputs);
  const retry = useCallback(() => {
    void fetchOutputs(thread.projectId);
    runs.retry();
  }, [fetchOutputs, runs, thread.projectId]);
  const items = useMemo(() => {
    if (!files || !docs || !runs.items) return undefined;
    const authors = new Set([thread.id, ...runs.items.map((c) => c.threadId)]);
    return [
      ...files.filter((file) => authors.has(file.threadId)),
      ...docs.filter(
        (doc) =>
          doc.contributorThreadIds?.some((id) => authors.has(id)) ||
          (doc.authorThreadId && authors.has(doc.authorThreadId)),
      ),
    ].toSorted((a, b) => b.updatedAt - a.updatedAt);
  }, [docs, files, runs.items, thread.id]);
  return (
    <section className="flex h-full min-w-0 flex-col" aria-label="Thread artifacts">
      {!thread.planMode && (
        <div className="shrink-0 border-b border-line px-3 py-2">
          <PublishFile thread={thread} />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error || runs.error ? (
          <EmptyState title="Couldn’t load artifacts" hint={error || runs.error} onRetry={retry} />
        ) : !items ? (
          <p className="p-4 text-sm text-fg-muted">Loading artifacts…</p>
        ) : items.length ? (
          <ul>
            {items.map((item) => (
              <OutputRow key={item.id} item={item} threadId={thread.id} />
            ))}
          </ul>
        ) : (
          <EmptyState
            title="No artifacts"
            hint="Files and documents published by this thread or its subagents will appear here."
          />
        )}
      </div>
    </section>
  );
}
