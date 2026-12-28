import { ArrowLeft, FileText, History, Pencil } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChangeEvent } from "react";

import { api } from "../../lib/api";
import { RelativeTime } from "../ui/RelativeTime";
import { useStore } from "../../store";
import type { DocRevision, ProjectDoc, ProjectDocSummary } from "../../types";
import { IconButton } from "../layout/IconButton";
import { PaneActions, PaneBar, PaneHeading, PaneTitle } from "../layout/PaneBar";
import { Select } from "../ui/Select";
import type { SelectOption } from "../ui/Select";
import { ProjectDocReader } from "./ProjectDocReader";

const LATEST = "latest";

/**
 * Agents open a document with its title as a heading, and the pane bar already shows the
 * title, so a first heading that repeats it is dropped from the rendered body.
 */
function withoutTitleHeading(markdown: string, title: string): string {
  const match = /^(?:[ \t]*\r?\n)* {0,3}#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*(?:\r?\n|$)/.exec(markdown);
  return match && match[1].trim() === title.trim() ? markdown.slice(match[0].length) : markdown;
}

/** A project document: read, its history, and editing a draft, under one pane bar. */
export function ProjectDocEditor({
  summary,
  selectedRevision,
  onSave,
  onBack,
  backLabel,
}: {
  summary: ProjectDocSummary;
  selectedRevision?: number;
  onSave: (doc: ProjectDoc) => void;
  onBack: () => void;
  backLabel: string;
}) {
  const { id, projectId, revision } = summary;
  const draft = useStore((s) => s.docDrafts[id]);
  const setDraft = useStore((s) => s.setDocDraft);
  const [viewSaved, setViewSaved] = useState(selectedRevision !== undefined);
  const [saving, setSaving] = useState(false);
  const [doc, setDoc] = useState<ProjectDoc>();
  const setSelectedRevision = useStore((s) => s.selectOutputRevision);
  const [showHistory, setHistoryOpen] = useState(selectedRevision !== undefined);
  const historyOpen = showHistory || selectedRevision !== undefined;
  const [history, setHistory] = useState<DocRevision[]>([]);
  const [failedRead, setFailedRead] = useState<{ revision: number; message: string }>();
  const [actionError, setActionError] = useState("");
  const targetRevision = selectedRevision ?? revision;

  useEffect(() => {
    let active = true;
    void api.docs.read(projectId, id, targetRevision).then(
      (result) => {
        if (active) {
          setDoc(result);
          setFailedRead(undefined);
        }
      },
      (error: Error) => {
        if (active) setFailedRead({ message: error.message, revision: targetRevision });
      },
    );
    return () => {
      active = false;
    };
  }, [projectId, id, targetRevision]);

  useEffect(() => {
    if (!historyOpen) return;
    let active = true;
    void api.docs.history(projectId, id).then(
      (result) => {
        if (active) setHistory(result.filter((item) => item.revision < revision));
      },
      (error: Error) => {
        if (active) setActionError(error.message);
      },
    );
    return () => {
      active = false;
    };
  }, [projectId, id, revision, historyOpen]);

  const conflict = !!draft && draft.revision !== revision;
  const visible = doc?.revision === targetRevision ? doc : undefined;
  const edited = !!draft && !viewSaved && selectedRevision === undefined;
  const readError = failedRead?.revision === targetRevision ? failedRead.message : "";
  const title = (edited ? draft.title : visible?.title) || summary.title;
  const body = useMemo(
    () => (visible ? withoutTitleHeading(visible.markdown, visible.title) : ""),
    [visible],
  );

  const edit = useCallback(() => {
    if (!visible || selectedRevision !== undefined) return;
    setActionError("");
    if (!draft) setDraft(id, visible);
    setViewSaved(false);
  }, [draft, id, selectedRevision, setDraft, visible]);

  const save = useCallback(async () => {
    if (!draft || !draft.title.trim() || conflict || saving) return;
    setSaving(true);
    setActionError("");
    try {
      const saved = await api.docs.update(projectId, id, draft.revision, {
        markdown: draft.markdown,
        title: draft.title,
      });
      onSave(saved);
      setDoc((current) => (!current || saved.revision >= current.revision ? saved : current));
      if (useStore.getState().docDrafts[id] === draft) {
        setDraft(id, null);
      }
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }, [conflict, draft, id, onSave, projectId, saving, setDraft]);
  const handleSave = useCallback(() => void save(), [save]);
  const showSaved = useCallback(() => setViewSaved(true), []);
  const discard = useCallback(() => {
    setDraft(id, null);
    setActionError("");
  }, [id, setDraft]);
  const toggleHistory = useCallback(() => {
    setHistoryOpen(!historyOpen);
    setSelectedRevision(undefined);
    setActionError("");
  }, [historyOpen, setSelectedRevision]);
  const chooseRevision = useCallback(
    (value: string) => {
      setActionError("");
      setHistoryOpen(true);
      setSelectedRevision(value === LATEST ? undefined : Number(value));
    },
    [setSelectedRevision],
  );
  const editTitle = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      if (draft) setDraft(id, { ...draft, title: event.target.value });
    },
    [draft, id, setDraft],
  );
  const editMarkdown = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      if (draft) setDraft(id, { ...draft, markdown: event.target.value });
    },
    [draft, id, setDraft],
  );
  const revisionOptions = useMemo<SelectOption<string>[]>(
    () => [
      { label: "Latest revision", value: LATEST },
      ...(selectedRevision === revision
        ? [{ label: `Revision ${revision}`, value: String(revision) }]
        : []),
      ...history.map((item) => ({
        hint: item.author,
        label: `Revision ${item.revision} · ${item.title}`,
        value: String(item.revision),
      })),
    ],
    [history, selectedRevision, revision],
  );

  return (
    <section className="flex h-full min-w-0 flex-col" aria-label={title}>
      <PaneBar>
        <PaneTitle>
          <IconButton icon={ArrowLeft} label={backLabel} onClick={onBack} />
          <FileText size={16} className="shrink-0 text-fg-faint" />
          <PaneHeading>{title}</PaneHeading>
          {visible && !edited && (
            <span
              className="shrink-0 text-xs text-fg-faint"
              title={`Revision ${visible.revision} by ${visible.author}`}
            >
              r{visible.revision} · {visible.author} · <RelativeTime at={visible.updatedAt} />
            </span>
          )}
        </PaneTitle>
        <PaneActions>
          {edited ? (
            <>
              <button type="button" className="btn-secondary" onClick={discard} disabled={saving}>
                Discard
              </button>
              <button type="button" className="btn-secondary" onClick={showSaved} disabled={saving}>
                View saved
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={handleSave}
                disabled={saving || conflict || !draft.title.trim()}
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </>
          ) : (
            <>
              <IconButton
                icon={History}
                label={historyOpen ? "Hide earlier revisions" : "Show earlier revisions"}
                active={historyOpen}
                onClick={toggleHistory}
              />
              <IconButton
                icon={Pencil}
                label={draft ? "Continue your draft" : "Edit the document"}
                disabled={!visible || selectedRevision !== undefined || saving}
                onClick={edit}
              />
            </>
          )}
        </PaneActions>
      </PaneBar>
      {!edited && historyOpen && (
        <div className="flex h-10 shrink-0 items-center border-b border-line bg-canvas px-4">
          <Select
            label="Document revision"
            compact
            value={selectedRevision === undefined ? LATEST : String(selectedRevision)}
            options={revisionOptions}
            onChange={chooseRevision}
          />
        </div>
      )}
      {(readError || actionError) && (
        <p className="px-4 pt-3 text-sm text-danger" role="alert">
          {readError || actionError}
        </p>
      )}
      {conflict && (
        <p className="px-4 pt-3 text-sm text-attention" role="status">
          The saved document changed. Your draft is based on revision {draft.revision}.
        </p>
      )}
      {edited ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 p-4">
          <input
            aria-label="Document title"
            className="field"
            maxLength={160}
            value={draft.title}
            disabled={saving}
            onChange={editTitle}
          />
          <textarea
            aria-label="Document Markdown"
            className="field min-h-0 flex-1 resize-none font-mono leading-5"
            value={draft.markdown}
            disabled={saving}
            onChange={editMarkdown}
          />
        </div>
      ) : visible ? (
        <ProjectDocReader key={visible.revision} markdown={body} />
      ) : (
        !readError && <p className="p-4 text-sm text-fg-muted">Loading the document…</p>
      )}
    </section>
  );
}
