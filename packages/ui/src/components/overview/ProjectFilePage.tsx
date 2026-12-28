import { ArrowLeft, Download } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useOutputBack } from "../../hooks/useOutputBack";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { RelativeTime } from "../ui/RelativeTime";
import type { FileArtifactContent, Project } from "../../types";
import { IconButton } from "../layout/IconButton";
import { PaneActions, PaneBar, PaneHeading, PaneTitle } from "../layout/PaneBar";
import { MarkdownContent } from "../Markdown";
import { EmptyState } from "../ui/EmptyState";
import { Select } from "../ui/Select";

const MAX_PREVIEW_BYTES = 128 * 1024;
const RASTER = new Set(["image/gif", "image/jpeg", "image/png", "image/webp"]);

function RasterPreview({ file }: { file: FileArtifactContent }) {
  const image = useRef<HTMLImageElement>(null);
  const [invalid, setInvalid] = useState(false);
  const failed = useCallback(() => setInvalid(true), []);
  useEffect(() => {
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }),
    );
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  if (invalid)
    return (
      <EmptyState
        title="Couldn’t display this image"
        hint="Save a copy to open it in another app."
      />
    );
  return (
    <img
      ref={image}
      alt={file.title}
      onError={failed}
      className="mx-auto max-h-full max-w-full object-contain"
    />
  );
}

function Preview({ file }: { file: FileArtifactContent }) {
  if (!file.size) return <EmptyState title="Empty file" />;
  if (RASTER.has(file.mimeType)) return <RasterPreview file={file} />;
  if (!file.mimeType.startsWith("text/"))
    return (
      <EmptyState
        title="No preview for this file type"
        hint="Save a copy to open it in another app."
      />
    );
  const clipped = file.size > MAX_PREVIEW_BYTES;
  const text = new TextDecoder().decode(file.bytes.subarray(0, MAX_PREVIEW_BYTES));
  return (
    <>
      {clipped && (
        <p role="status" className="mb-3 text-sm text-fg-muted">
          Previewing the first 128 KiB. Save a copy for the full file.
        </p>
      )}
      {file.mimeType === "text/markdown" ? (
        <article className="mx-auto max-w-180 break-words">
          <MarkdownContent text={text} variant="document" />
        </article>
      ) : (
        <pre className="whitespace-pre-wrap break-words font-mono text-sm text-fg">{text}</pre>
      )}
    </>
  );
}

export function ProjectFilePage({
  project,
  fileId,
  revision,
}: {
  project: Project;
  fileId: string;
  revision?: number;
}) {
  const files = useStore((s) => s.filesByProject[project.id]);
  const summary = files?.find((f) => f.id === fileId);
  const loadError = useStore((s) => s.outputErrors[project.id]);
  const fetchOutputs = useStore((s) => s.fetchOutputs);
  const { back, backLabel } = useOutputBack(project);
  const setSelected = useStore((s) => s.selectOutputRevision);
  const [content, setContent] = useState<FileArtifactContent>();
  const [readError, setReadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const target = revision ?? summary?.revision;
  const latest = summary?.revision ?? target ?? 1;
  const file = content?.revision === target ? content : undefined;
  const options = useMemo(
    () =>
      Array.from({ length: latest }, (_, index) => ({
        label: `Revision ${latest - index}`,
        value: String(latest - index),
        hint: index === 0 ? "Latest" : undefined,
      })),
    [latest],
  );
  const choose = useCallback(
    (value: string) => {
      setSelected(Number(value) === latest ? undefined : Number(value));
      setReadError("");
      setSaveError("");
    },
    [latest, setSelected],
  );

  useEffect(() => {
    if (!target) return;
    let active = true;
    void api.artifacts.read(project.id, fileId, target).then(
      (result) => {
        if (active) {
          setContent(result);
          setReadError("");
        }
      },
      (error: Error) => {
        if (active) setReadError(error.message);
      },
    );
    return () => {
      active = false;
    };
  }, [project.id, fileId, target, attempt]);

  const retry = useCallback(() => {
    setReadError("");
    void fetchOutputs(project.id);
    setAttempt((n) => n + 1);
  }, [fetchOutputs, project.id]);
  const save = useCallback(async () => {
    if (!file) return;
    setSaving(true);
    setSaveError("");
    try {
      await api.artifacts.save(project.id, file.id, file.revision);
    } catch (error) {
      setSaveError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }, [file, project.id]);
  const error =
    readError ||
    (!file &&
      !summary &&
      (loadError || (files && !target && "The file isn’t available in this project.")));
  return (
    <section aria-label="File artifact" className="flex h-full min-w-0 flex-col bg-canvas">
      <PaneBar>
        <PaneTitle>
          <IconButton icon={ArrowLeft} label={backLabel} onClick={back} />
          <PaneHeading title={file?.path ?? summary?.path}>
            {file?.title ?? summary?.title ?? "Artifact"}
          </PaneHeading>
        </PaneTitle>
        <PaneActions>
          {latest > 1 && (
            <Select
              compact
              label="File revision"
              value={String(target)}
              options={options}
              onChange={choose}
            />
          )}
          <button type="button" className="btn-secondary" onClick={save} disabled={!file || saving}>
            <Download size={16} /> {saving ? "Saving…" : "Save As…"}
          </button>
        </PaneActions>
      </PaneBar>
      {saveError && (
        <p className="px-4 pt-3 text-sm text-danger" role="alert">
          {saveError}
        </p>
      )}
      {error ? (
        <EmptyState title="Couldn’t read this artifact" hint={error} onRetry={retry} />
      ) : file ? (
        <>
          <div className="flex h-8 shrink-0 items-center gap-3 border-b border-line px-4 text-xs text-fg-muted">
            <span className="truncate font-mono" title={file.path}>
              {file.path}
            </span>
            <span className="truncate" title={file.author}>
              {file.author}
            </span>
            <span className="ml-auto shrink-0">
              {file.size.toLocaleString()} bytes · <RelativeTime at={file.updatedAt} />
            </span>
          </div>
          <div key={file.revision} className="min-h-0 flex-1 overflow-auto p-4">
            <Preview file={file} />
          </div>
        </>
      ) : (
        <p className="m-auto text-sm text-fg-muted">Loading the artifact…</p>
      )}
    </section>
  );
}
