import { Check, X } from "lucide-react";
import { useCallback, useState } from "react";
import type { ChangeEvent, FocusEvent, FormEvent, KeyboardEvent } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { ProjectThread } from "../../types";
import { IconButton } from "../layout/IconButton";

function selectTitle(event: FocusEvent<HTMLInputElement>) {
  event.currentTarget.select();
}

export function ThreadTitleEditor({ thread, done }: { thread: ProjectThread; done: () => void }) {
  const [title, setTitle] = useState(thread.title);
  const [busy, setBusy] = useState(false);
  const notify = useStore((s) => s.addNotification);
  const changeTitle = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => setTitle(event.target.value),
    [],
  );
  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.nativeEvent.isComposing && !busy) {
        event.preventDefault();
        done();
      }
    },
    [busy, done],
  );
  const submit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!title.trim() || busy) return;
      if (title.trim() === thread.title) return done();
      setBusy(true);
      try {
        await api.threads.rename(thread.id, title.trim());
        done();
      } catch (error) {
        notify({
          type: "error",
          message: `Couldn’t rename the thread. ${(error as Error).message}`,
        });
        setBusy(false);
      }
    },
    [title, busy, thread.id, thread.title, notify, done],
  );
  return (
    <form
      onSubmit={submit}
      className="flex min-w-0 flex-1 items-center gap-1"
      onKeyDown={onKeyDown}
    >
      <input
        aria-label="Thread title"
        className="field min-w-0 flex-1"
        autoFocus
        onFocus={selectTitle}
        value={title}
        disabled={busy}
        onChange={changeTitle}
      />
      <button
        type="submit"
        title="Save title"
        aria-label="Save title"
        disabled={busy || !title.trim()}
        className="flex size-7 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-hover disabled:opacity-40"
      >
        <Check size={16} />
      </button>
      <IconButton icon={X} label="Cancel rename" disabled={busy} onClick={done} />
    </form>
  );
}
