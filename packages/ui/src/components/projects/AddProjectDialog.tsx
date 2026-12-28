import { ArrowUp, Folder, FolderGit2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, MouseEvent } from "react";

import { LOCAL_SERVER_ID } from "@agentforge/common/ipc";
import type { DirectoryListing } from "@agentforge/common/rpc";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { IconButton } from "../layout/IconButton";
import { Select } from "../ui/Select";

/**
 * Walks a server's filesystem: a remote machine has no file dialog this app can open.
 */
function DirectoryBrowser({
  serverId,
  busy,
  onAdd,
}: {
  serverId: string;
  busy: boolean;
  onAdd: (path: string) => void;
}) {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [draft, setDraft] = useState("");
  // The browser mounts per server and starts loading its home directory at once.
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const request = useRef(0);

  // Only the newest listing lands: a slow reply for a folder already left is dropped.
  const load = useCallback(
    (path?: string) => {
      const id = ++request.current;
      api.fs
        .listDirectory(serverId, path)
        .then((next) => {
          if (id === request.current) {
            setListing(next);
            setDraft(next.path);
            setError("");
          }
        })
        .catch((failure: Error) => {
          if (id === request.current) {
            setError(failure.message);
          }
        })
        .finally(() => {
          if (id === request.current) {
            setLoading(false);
          }
        });
    },
    [serverId],
  );

  useEffect(() => {
    load();
  }, [load]);

  function open(path: string) {
    setLoading(true);
    load(path);
  }

  function go(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft.trim()) {
      open(draft.trim());
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <form className="flex items-center gap-2" onSubmit={go}>
        <IconButton
          icon={ArrowUp}
          label="Parent folder"
          disabled={!listing?.parent || loading}
          onClick={() => listing?.parent && open(listing.parent)}
        />
        <input
          className="field min-w-0 flex-1 font-mono"
          aria-label="Folder path"
          value={draft}
          spellCheck={false}
          onChange={(event) => setDraft(event.target.value)}
        />
      </form>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <ul
        aria-busy={loading}
        aria-label="Folders"
        className="min-h-48 flex-1 overflow-y-auto rounded border border-line"
      >
        {listing?.entries.length === 0 && (
          <li className="px-3 py-2 text-sm text-fg-muted">No folders here.</li>
        )}
        {listing?.entries.map((entry) => {
          const Icon = entry.isGitRepo ? FolderGit2 : Folder;
          return (
            <li key={entry.path}>
              <button
                type="button"
                className="flex h-8 w-full items-center gap-2 px-3 text-left text-sm text-fg hover:bg-hover"
                title={entry.path}
                onClick={() => open(entry.path)}
              >
                <Icon
                  size={16}
                  aria-hidden="true"
                  className={entry.isGitRepo ? "text-accent" : "text-fg-muted"}
                />
                <span className="truncate">{entry.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">
          {listing?.isGitRepo ? "This folder is a Git repository." : "Open a Git repository."}
        </p>
        <button
          type="button"
          className="btn-primary h-8 disabled:opacity-40"
          disabled={!listing?.isGitRepo || loading || busy}
          onClick={() => listing && onAdd(listing.path)}
        >
          {busy ? "Adding…" : "Add project"}
        </button>
      </div>
    </div>
  );
}

/** Adds a repository as a project on a chosen server. */
export function AddProjectDialog() {
  const servers = useStore((s) => s.servers);
  const addProjectAt = useStore((s) => s.addProjectAt);
  const close = useStore((s) => s.closeAddProject);
  const [serverId, setServerId] = useState(LOCAL_SERVER_ID);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const server = servers.find((item) => item.id === serverId);
  const connected = server?.status === "connected";

  useLayoutEffect(() => {
    dialog.current?.focus();
  }, []);

  async function add(path: string) {
    setBusy(true);
    try {
      await addProjectAt(serverId, path);
    } finally {
      setBusy(false);
    }
  }

  async function chooseLocal() {
    try {
      const path = await api.dialogs.pickDirectory();
      if (path !== null) {
        await add(path);
      }
    } catch (failure) {
      useStore.getState().addNotification({ message: (failure as Error).message, type: "error" });
    }
  }

  function handleBackdrop(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) {
      close();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && !event.defaultPrevented) {
      close();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-sidebar/70 animate-fade-in"
      onClick={handleBackdrop}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-project-title"
        tabIndex={-1}
        className="flex h-[min(36rem,80vh)] w-140 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg border border-line bg-overlay shadow-overlay outline-none"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id="add-project-title" className="text-base font-semibold text-fg-strong">
            Add project
          </h2>
          <IconButton icon={X} label="Close" onClick={close} />
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 p-5">
          <label className="flex flex-col gap-2 text-sm text-fg">
            Server
            <Select
              value={serverId}
              options={servers.map((item) => ({
                disabled: item.status !== "connected",
                hint: item.status === "connected" ? undefined : "Offline",
                label: item.name,
                title: item.address ?? "This computer",
                value: item.id,
              }))}
              onChange={setServerId}
            />
          </label>
          {!connected ? (
            <p role="status" className="text-sm text-fg-muted">
              {server ? `${server.name} is not connected.` : "Choose a server."}
            </p>
          ) : serverId === LOCAL_SERVER_ID ? (
            <div className="flex flex-col items-start gap-3">
              <p className="text-sm text-fg-muted">
                Choose a Git repository or start one in a new folder.
              </p>
              <button
                type="button"
                className="btn-primary h-8 disabled:opacity-40"
                disabled={busy}
                onClick={() => void chooseLocal()}
              >
                {busy ? "Adding…" : "Choose folder…"}
              </button>
            </div>
          ) : (
            <DirectoryBrowser
              key={serverId}
              serverId={serverId}
              busy={busy}
              onAdd={(path) => void add(path)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
