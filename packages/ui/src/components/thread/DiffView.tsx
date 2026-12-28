import {
  type AnnotationSide,
  type CodeViewDiffItem,
  type CodeViewItem,
  type CodeViewLineSelection,
  type CodeViewOptions,
  type DiffLineAnnotation,
  type LineAnnotation,
  parsePatchFiles,
  type SelectedLineRange,
} from "@pierre/diffs";
import { CodeView, WorkerPoolContextProvider } from "@pierre/diffs/react";
// eslint-disable-next-line import/default
import WorkerUrl from "@pierre/diffs/worker/worker.js?worker&url";
import { ChevronDown, ChevronRight, MessageSquare, Send, Trash2, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { useStore } from "../../store";
import { DIFF_THEMES } from "../../theme";
import type { DiffComment, DiffFile, DiffResult } from "../../types";
import { EmptyState } from "../ui/EmptyState";

const EMPTY_COMMENTS: DiffComment[] = [];

const LARGE_DIFF_THRESHOLD = 150;

const HIGHLIGHTER_OPTIONS = { theme: DIFF_THEMES };

const POOL_OPTIONS = {
  workerFactory: () => new Worker(WorkerUrl, { type: "module" }),
};

type CommentAnnotation = { kind: "saved"; comment: DiffComment } | { kind: "draft" };

interface DiffViewProps {
  diff: DiffResult | null;
  isLoading: boolean;
  comments: DiffComment[];
  onAddComment: (
    filePath: string,
    side: "additions" | "deletions",
    startLine: number,
    endLine: number,
    content: string,
  ) => Promise<void>;
  onDeleteComment: (commentId: string) => Promise<void>;
}

function hashKey(key: string): number {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (Math.imul(hash, 31) + key.charCodeAt(i)) | 0;
  }
  return hash;
}

export function DiffView({
  diff,
  isLoading,
  comments,
  onAddComment,
  onDeleteComment,
}: DiffViewProps) {
  const [userCollapsedIds, setUserCollapsedIds] = useState<Set<string>>(new Set());
  const [userExpandedIds, setUserExpandedIds] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState<CodeViewLineSelection | null>(null);
  const scheme = useStore((s) => s.scheme);

  const raw = diff?.raw;
  const generatedRaw = diff?.generatedRaw;
  const files = diff?.files;

  const allFileDiffs = useMemo(
    () => (raw ? parsePatchFiles(raw).flatMap((p) => p.files) : []),
    [raw],
  );

  const generatedFileDiffs = useMemo(
    () => (generatedRaw ? parsePatchFiles(generatedRaw).flatMap((p) => p.files) : []),
    [generatedRaw],
  );

  const generatedFileNames = useMemo(
    () => new Set(generatedFileDiffs.map((f) => f.name)),
    [generatedFileDiffs],
  );

  const fileStatsByPath = useMemo(() => {
    const map = new Map<string, DiffFile>();
    files?.forEach((f) => map.set(f.path, f));
    return map;
  }, [files]);

  // Items that are auto-collapsed: large diffs and generated files
  const autoCollapsedIds = useMemo(() => {
    const set = new Set<string>();
    files?.forEach((f) => {
      if (f.additions + f.deletions > LARGE_DIFF_THRESHOLD) set.add(f.path);
    });
    generatedFileNames.forEach((id) => set.add(id));
    return set;
  }, [files, generatedFileNames]);

  const commentsByPath = useMemo(() => {
    const map = new Map<string, DiffComment[]>();
    for (const c of comments) {
      const list = map.get(c.filePath) ?? [];
      list.push(c);
      map.set(c.filePath, list);
    }
    return map;
  }, [comments]);

  const toggleCollapse = useCallback((id: string, isCurrentlyCollapsed: boolean) => {
    if (isCurrentlyCollapsed) {
      setUserCollapsedIds((prev) => {
        const s = new Set(prev);
        s.delete(id);
        return s;
      });
      setUserExpandedIds((prev) => {
        const s = new Set(prev);
        s.add(id);
        return s;
      });
    } else {
      setUserCollapsedIds((prev) => {
        const s = new Set(prev);
        s.add(id);
        return s;
      });
      setUserExpandedIds((prev) => {
        const s = new Set(prev);
        s.delete(id);
        return s;
      });
      setDraft((prev) => (prev?.id === id ? null : prev));
    }
  }, []);

  const items = useMemo<CodeViewDiffItem<CommentAnnotation>[]>(() => {
    return [...allFileDiffs, ...generatedFileDiffs].map((fileDiff) => {
      const id = fileDiff.name;
      const fileComments = commentsByPath.get(id) ?? EMPTY_COMMENTS;
      const isDraftHere = draft?.id === id;

      const collapsed = userExpandedIds.has(id)
        ? false
        : userCollapsedIds.has(id)
          ? true
          : autoCollapsedIds.has(id);

      const annotations: DiffLineAnnotation<CommentAnnotation>[] = [
        ...fileComments.map((c) => ({
          lineNumber: c.endLine,
          metadata: { comment: c, kind: "saved" as const },
          side: c.side as AnnotationSide,
        })),
        ...(isDraftHere && draft
          ? [
              {
                lineNumber: draft.range.end,
                metadata: { kind: "draft" as const },
                side: (draft.range.endSide ?? draft.range.side ?? "additions") as AnnotationSide,
              },
            ]
          : []),
      ];

      const stateKey = [
        collapsed ? "1" : "0",
        fileComments.map((c) => c.id).join("|"),
        isDraftHere && draft
          ? `${draft.range.start}:${draft.range.end}:${draft.range.endSide ?? ""}`
          : "",
      ].join("~");

      return {
        id,
        type: "diff" as const,
        fileDiff,
        annotations,
        // CodeView re-renders an item only when its version changes.
        version: hashKey(stateKey),
        collapsed,
      };
    });
  }, [
    allFileDiffs,
    generatedFileDiffs,
    commentsByPath,
    draft,
    userExpandedIds,
    userCollapsedIds,
    autoCollapsedIds,
  ]);

  const handleDraftSubmit = useCallback(
    async (content: string) => {
      if (!draft || !content.trim()) return;
      await onAddComment(
        draft.id,
        (draft.range.endSide ?? draft.range.side ?? "additions") as "additions" | "deletions",
        draft.range.start,
        draft.range.end,
        content.trim(),
      );
      setDraft(null);
    },
    [draft, onAddComment],
  );

  const handleDraftCancel = useCallback(() => setDraft(null), []);

  const options = useMemo<CodeViewOptions<CommentAnnotation, unknown>>(
    () => ({
      diffStyle: "unified",
      theme: DIFF_THEMES,
      themeType: scheme,
      enableGutterUtility: true,
      enableLineSelection: true,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      onGutterUtilityClick: ((range: SelectedLineRange, context: any) => {
        if (context?.type === "diff") setDraft({ id: context.item.id, range });
      }) as CodeViewOptions<CommentAnnotation, unknown>["onGutterUtilityClick"],
    }),
    [scheme],
  );

  const renderAnnotation = useCallback(
    (
      ann: DiffLineAnnotation<CommentAnnotation> | LineAnnotation<CommentAnnotation>,
      _content: unknown,
      item: CodeViewItem<CommentAnnotation>,
    ) => {
      if (ann.metadata?.kind === "draft" && item.id === draft?.id) {
        return (
          <CommentDraftForm
            range={draft.range}
            onSubmit={handleDraftSubmit}
            onCancel={handleDraftCancel}
          />
        );
      }
      if (ann.metadata?.kind === "saved") {
        return <CommentCard comment={ann.metadata.comment} onDeleteComment={onDeleteComment} />;
      }
      return null;
    },
    [draft, handleDraftSubmit, handleDraftCancel, onDeleteComment],
  );

  const renderCustomHeader = useCallback(
    (item: CodeViewItem<CommentAnnotation>) => {
      const stats = fileStatsByPath.get(item.id);
      const isGenerated = generatedFileNames.has(item.id);
      const fileComments = commentsByPath.get(item.id) ?? EMPTY_COMMENTS;
      const collapsed = item.collapsed ?? false;

      return (
        <button
          type="button"
          className="w-full py-2 px-3 flex items-center gap-2 hover:bg-hover transition-colors text-left"
          // eslint-disable-next-line react-perf/jsx-no-new-function-as-prop
          onClick={() => toggleCollapse(item.id, collapsed)}
        >
          {collapsed ? (
            <ChevronRight size={16} className="text-fg-muted flex-shrink-0" />
          ) : (
            <ChevronDown size={16} className="text-fg-muted flex-shrink-0" />
          )}
          <span className="font-mono text-xs text-fg truncate">{item.id}</span>
          {isGenerated && <span className="text-xs text-fg-faint">generated</span>}
          {fileComments.length > 0 && (
            <span className="flex items-center gap-1 text-sm text-accent">
              <MessageSquare size={16} />
              {fileComments.length}
            </span>
          )}
          {stats && (
            <span className="text-sm flex-shrink-0 ml-auto">
              <span className="text-success">+{stats.additions}</span>{" "}
              <span className="text-danger">−{stats.deletions}</span>
            </span>
          )}
        </button>
      );
    },
    [fileStatsByPath, generatedFileNames, commentsByPath, toggleCollapse],
  );

  const hasChanges = !!diff && diff.files.length > 0;

  return (
    <WorkerPoolContextProvider poolOptions={POOL_OPTIONS} highlighterOptions={HIGHLIGHTER_OPTIONS}>
      <div className="flex flex-col h-full">
        <div className="h-8 px-3 border-b border-line flex items-center justify-between flex-shrink-0 bg-sidebar">
          <div className="flex items-center gap-2">
            {/* The dock tab names the panel; this strip only summarises the change. */}
            {diff && hasChanges && (
              <span className="text-sm text-fg-muted">
                {diff.files.length} {diff.files.length === 1 ? "file" : "files"}
              </span>
            )}
            {comments.length > 0 && (
              <span className="tag bg-accent-soft text-accent">
                {comments.length} comment{comments.length !== 1 ? "s" : ""}
              </span>
            )}
          </div>
          {diff && hasChanges && (
            <span className="text-sm text-fg-muted">
              <span className="text-success">+{diff.totalAdditions}</span>{" "}
              <span className="text-danger">−{diff.totalDeletions}</span>
            </span>
          )}
        </div>

        <div className="flex-1 overflow-hidden bg-sidebar">
          {isLoading && (
            <div className="flex items-center justify-center h-full text-fg-faint text-sm">
              Loading…
            </div>
          )}
          {!isLoading && !hasChanges && (
            <EmptyState title="No changes" hint="Edits in this checkout appear here." />
          )}
          {!isLoading && hasChanges && (
            <CodeView
              items={items}
              options={options}
              renderAnnotation={renderAnnotation}
              renderCustomHeader={renderCustomHeader}
              className="h-full"
            />
          )}
        </div>
      </div>
    </WorkerPoolContextProvider>
  );
}

function CommentDraftForm({
  range,
  onSubmit,
  onCancel,
}: {
  range: SelectedLineRange;
  onSubmit: (content: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [content, setContent] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const submit = useCallback(async () => {
    if (!content.trim()) return;
    setIsSaving(true);
    try {
      await onSubmit(content.trim());
    } finally {
      setIsSaving(false);
    }
  }, [content, onSubmit]);

  const handleContentChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setContent(e.target.value);
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        submit();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    },
    [submit, onCancel],
  );

  const rangeLabel =
    range.start === range.end ? `Line ${range.end}` : `Lines ${range.start}–${range.end}`;

  return (
    <div className="mx-2 my-1 rounded border border-line bg-raised p-2">
      <div className="flex items-center gap-2 mb-1">
        <MessageSquare size={16} className="text-accent" />
        <span className="text-sm text-fg-faint">{rangeLabel}</span>
      </div>
      <textarea
        className="field resize-none px-2 py-1"
        rows={3}
        placeholder="Leave a comment… (Ctrl+Enter to save, Esc to cancel)"
        value={content}
        onChange={handleContentChange}
        onKeyDown={handleKeyDown}
        autoFocus
      />
      <div className="flex gap-2 mt-1 justify-end">
        <button className="btn-secondary px-2 flex items-center gap-1" onClick={onCancel}>
          <X size={16} />
          Cancel
        </button>
        <button
          className="btn-primary px-2 flex items-center gap-1"
          onClick={submit}
          disabled={isSaving || !content.trim()}
        >
          <Send size={16} />
          {isSaving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}

function CommentCard({
  comment,
  onDeleteComment,
}: {
  comment: DiffComment;
  onDeleteComment: (id: string) => Promise<void>;
}) {
  const handleDelete = useCallback(
    () => onDeleteComment(comment.id),
    [comment.id, onDeleteComment],
  );
  return (
    <div className="mx-2 my-1 flex items-start gap-2 rounded border border-line bg-raised px-3 py-2">
      <MessageSquare size={16} className="text-accent mt-1 flex-shrink-0" />
      <span className="flex-1 text-sm text-fg-muted whitespace-pre-wrap break-words">
        {comment.content}
      </span>
      <button
        className="flex-shrink-0 text-fg-faint hover:text-danger transition-colors"
        onClick={handleDelete}
        title="Delete comment"
      >
        <Trash2 size={16} />
      </button>
    </div>
  );
}
