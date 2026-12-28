import { SiGithub, SiLinear } from "@icons-pack/react-simple-icons";
import { clsx } from "clsx";
import { Check, ExternalLink, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent, MouseEvent } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { IssueImport } from "../../types";
import { EmptyState } from "../ui/EmptyState";

type Provider = IssueImport["provider"];

interface Row extends IssueImport {
  state: string;
  labels: string[];
}

function matches(query: string, row: Row): boolean {
  const q = query.trim().toLowerCase().replace(/^#/, "");
  return !q || row.title.toLowerCase().includes(q) || row.key.toLowerCase().includes(q);
}

async function loadIssues(provider: Provider, projectId: string): Promise<Row[]> {
  if (provider === "github") {
    const issues = await api.integrations.github.listIssues(projectId, "open");
    return issues.map((i) => ({
      body: i.body,
      key: `#${i.number}`,
      labels: i.labels,
      provider,
      state: i.state,
      title: i.title,
      url: i.url,
    }));
  }
  const issues = await api.integrations.linear.listIssues(projectId);
  return issues.map((i) => ({
    body: i.description,
    key: i.identifier,
    labels: i.labels,
    provider,
    state: i.state,
    title: i.title,
    url: i.url,
  }));
}

const NO_ROWS: Row[] = [];

/** Pick GitHub or Linear issues and add them to a thread as tasks. */
export function IssueImportModal({
  threadId,
  projectId,
  onClose,
}: {
  threadId: string;
  projectId: string;
  onClose: () => void;
}) {
  const addNotification = useStore((s) => s.addNotification);
  const [available, setAvailable] = useState<Provider[]>([]);
  const [chosenProvider, setChosenProvider] = useState<Provider | null>(null);
  const provider = chosenProvider ?? available[0] ?? null;
  // Tagged with its provider so switching providers reads as loading until the new list lands.
  const [loaded, setLoaded] = useState<{ provider: Provider; rows: Row[] } | null>(null);
  const rows = loaded && loaded.provider === provider ? loaded.rows : NO_ROWS;
  const loading = provider !== null && loaded?.provider !== provider;
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  // Use the top layer so a moving sidebar cannot clip the dialog or take its focus.
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      api.integrations.getProjectConfig("github", projectId),
      api.integrations.getProjectConfig("linear", projectId),
    ]).then(([github, linear]) => {
      if (cancelled) {
        return;
      }
      const next: Provider[] = [];
      if (github.status === "fulfilled" && github.value.hasPat && github.value.owner) {
        next.push("github");
      }
      if (linear.status === "fulfilled" && linear.value.hasPat) {
        next.push("linear");
      }
      setAvailable(next);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    if (!provider) {
      return;
    }
    let cancelled = false;
    loadIssues(provider, projectId)
      .then((next) => !cancelled && setLoaded({ provider, rows: next }))
      .catch((error: Error) => {
        if (!cancelled) {
          setLoaded({ provider, rows: [] });
          addNotification({ message: error.message, type: "error" });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [provider, projectId, addNotification]);

  const openSettings = useStore((s) => s.openSettings);
  const handleConnect = useCallback(() => {
    onClose();
    openSettings();
  }, [onClose, openSettings]);
  const visible = useMemo(() => rows.filter((row) => matches(search, row)), [rows, search]);

  const toggle = useCallback((url: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(url)) {
        next.delete(url);
      } else {
        next.add(url);
      }
      return next;
    });
  }, []);

  const handleImport = useCallback(async () => {
    setImporting(true);
    try {
      const issues = rows
        .filter((row) => selected.has(row.url))
        .map(({ provider: p, key, title, body, url }) => ({ body, key, provider: p, title, url }));
      const created = await api.tasks.importIssues(threadId, issues);
      addNotification({ message: `Imported ${created.length} issue(s).`, type: "info" });
      onClose();
    } catch (error) {
      addNotification({ message: (error as Error).message, type: "error" });
    } finally {
      setImporting(false);
    }
  }, [rows, selected, threadId, addNotification, onClose]);

  const handleSearch = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => setSearch(e.target.value),
    [],
  );
  const showProvider = useCallback((next: Provider) => {
    setChosenProvider(next);
    setSelected(new Set());
  }, []);
  const showGithub = useCallback(() => showProvider("github"), [showProvider]);
  const showLinear = useCallback(() => showProvider("linear"), [showProvider]);
  const handleBackdrop = useCallback(
    (e: MouseEvent) => {
      if (e.target === e.currentTarget) {
        onClose();
      }
    },
    [onClose],
  );
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing) {
        e.preventDefault();
        onClose();
      }
    },
    [onClose],
  );

  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      aria-modal="true"
      aria-label="Import issues as tasks"
      className="fixed inset-0 size-full max-h-none max-w-none items-center justify-center bg-transparent p-0 text-fg open:flex backdrop:bg-sidebar/70 animate-fade-in"
      onClick={handleBackdrop}
      onKeyDown={handleKeyDown}
    >
      <div className="w-140 max-h-[80vh] flex flex-col overflow-hidden rounded-lg border border-line bg-overlay shadow-overlay">
        <div className="flex items-center justify-between px-5 py-3 border-b border-line">
          <span className="text-base font-semibold text-fg-strong">Import issues as tasks</span>
          <button
            type="button"
            aria-label="Close issue import"
            className="text-fg-faint hover:text-fg"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        {available.length === 0 ? (
          <EmptyState
            title="No issue trackers connected"
            hint="Connect GitHub or Linear in Settings to import issues."
            action={
              <button type="button" className="btn-primary" onClick={handleConnect}>
                Open settings
              </button>
            }
          />
        ) : (
          <div className="flex flex-col gap-3 px-5 py-4 min-h-0">
            <div className="flex items-center gap-2">
              {available.includes("github") && (
                <button
                  className={clsx(
                    "btn-secondary px-3 flex items-center gap-2",
                    provider === "github" && "border-accent bg-accent-soft text-accent",
                  )}
                  onClick={showGithub}
                >
                  <SiGithub size={16} />
                  GitHub
                </button>
              )}
              {available.includes("linear") && (
                <button
                  className={clsx(
                    "btn-secondary px-3 flex items-center gap-2",
                    provider === "linear" && "border-accent bg-accent-soft text-accent",
                  )}
                  onClick={showLinear}
                >
                  <SiLinear size={16} />
                  Linear
                </button>
              )}
            </div>
            <input
              className="field"
              placeholder="Search title or number"
              value={search}
              onChange={handleSearch}
            />
            <div className="flex flex-col gap-1 overflow-y-auto min-h-30 max-h-[45vh]">
              {loading && <p className="text-sm text-fg-faint">Loading…</p>}
              {!loading && visible.length === 0 && (
                <EmptyState
                  title={rows.length ? "No issues match your search" : "No open issues"}
                />
              )}
              {visible.map((row) => (
                <IssueRow
                  key={row.url}
                  row={row}
                  selected={selected.has(row.url)}
                  onToggle={toggle}
                />
              ))}
            </div>
            <div className="flex justify-end">
              <button
                className="btn-primary"
                onClick={handleImport}
                disabled={selected.size === 0 || importing}
              >
                {importing ? "Importing…" : `IMPORT ${selected.size || ""}`.trim()}
              </button>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}

function IssueRow({
  row,
  selected,
  onToggle,
}: {
  row: Row;
  selected: boolean;
  onToggle: (url: string) => void;
}) {
  const handleClick = useCallback(() => onToggle(row.url), [onToggle, row.url]);
  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onToggle(row.url);
      }
    },
    [onToggle, row.url],
  );
  const stop = useCallback((e: MouseEvent) => e.stopPropagation(), []);

  return (
    <div
      role="checkbox"
      aria-checked={selected}
      tabIndex={0}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      className={clsx(
        "flex items-start gap-2 p-2 rounded border cursor-pointer transition-colors",
        selected ? "border-accent bg-selected" : "border-line bg-raised hover:border-line-strong",
      )}
    >
      <span
        className={clsx(
          "size-4 mt-1 rounded border flex items-center justify-center flex-shrink-0",
          selected ? "border-accent bg-accent text-on-accent" : "border-line",
        )}
      >
        {selected && <Check size={12} strokeWidth={3} />}
      </span>
      <span className="text-fg-muted text-xs font-mono w-14 truncate mt-1">{row.key}</span>
      <div className="flex-1 min-w-0">
        <p className="text-fg text-sm truncate">{row.title}</p>
        <div className="flex items-center gap-1 mt-1 flex-wrap">
          <span className="text-fg-faint text-xs">{row.state}</span>
          {row.labels.slice(0, 3).map((label) => (
            <span key={label} className="tag bg-hover text-fg-muted">
              {label}
            </span>
          ))}
        </div>
      </div>
      <a
        href={row.url}
        target="_blank"
        rel="noreferrer"
        className="text-fg-faint hover:text-accent p-1"
        onClick={stop}
        title="Open in browser"
      >
        <ExternalLink size={16} />
      </a>
    </div>
  );
}
