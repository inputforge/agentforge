import { clsx } from "clsx";
import { Import, Plus, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { ProjectThread, Task } from "../../types";
import { TaskSourceTag } from "../tasks/TaskSourceTag";
import { TaskStatusButton } from "../tasks/TaskStatusButton";
import { IssueImportModal } from "./IssueImportModal";
import { EmptyState } from "../ui/EmptyState";

const NO_TASKS: Task[] = [];

function TaskRow({ task }: { task: Task }) {
  const addNotification = useStore((s) => s.addNotification);
  const handleDelete = useCallback(() => {
    api.tasks
      .delete(task.id)
      .catch((error: Error) => addNotification({ message: error.message, type: "error" }));
  }, [task.id, addNotification]);

  return (
    <div className="group flex items-start gap-2 px-4 py-2 border-b border-line/50 hover:bg-hover">
      <span className="mt-1">
        <TaskStatusButton task={task} />
      </span>
      <div className="flex-1 min-w-0">
        <p
          className={clsx(
            "text-sm leading-4",
            task.status === "done" ? "text-fg-faint line-through" : "text-fg-strong",
          )}
        >
          {task.title}
        </p>
        {task.notes && (
          <p className="text-sm text-fg-muted line-clamp-2 mt-1 whitespace-pre-wrap">
            {task.notes}
          </p>
        )}
      </div>
      <TaskSourceTag task={task} />
      <button
        className="text-fg-faint hover:text-danger opacity-0 group-hover:opacity-100 transition-opacity"
        onClick={handleDelete}
        title="Delete task"
      >
        <Trash2 size={16} strokeWidth={1.2} />
      </button>
    </div>
  );
}

/** The thread's checklist: what the agent planned, what it tracks, what you added. */
export function ThreadTasks({ thread }: { thread: ProjectThread }) {
  const tasks = useStore((s) => s.tasksByThread[thread.id]) ?? NO_TASKS;
  const addNotification = useStore((s) => s.addNotification);
  const [title, setTitle] = useState("");
  const [importing, setImporting] = useState(false);

  const handleTitle = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => setTitle(e.target.value),
    [],
  );
  const handleAdd = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      const value = title.trim();
      if (!value) {
        return;
      }
      setTitle("");
      try {
        await api.tasks.create({ threadId: thread.id, title: value });
      } catch (error) {
        setTitle(value);
        addNotification({ message: (error as Error).message, type: "error" });
      }
    },
    [title, thread.id, addNotification],
  );
  const openImport = useCallback(() => setImporting(true), []);
  const closeImport = useCallback(() => setImporting(false), []);

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto">
        {tasks.length === 0 ? (
          <EmptyState
            title="No tasks"
            hint="The agent adds tasks as it plans. Add your own or import issues below."
          />
        ) : (
          tasks.map((task) => <TaskRow key={task.id} task={task} />)
        )}
      </div>
      <form
        className="flex items-center gap-2 p-3 border-t border-line bg-sidebar"
        onSubmit={handleAdd}
      >
        <input
          className="field flex-1"
          placeholder="Add a task…"
          value={title}
          onChange={handleTitle}
        />
        <button className="btn-primary px-3 flex items-center gap-1" type="submit">
          <Plus size={16} />
          Add
        </button>
        <button
          className="btn-secondary px-3 flex items-center gap-1"
          type="button"
          onClick={openImport}
          title="Import GitHub or Linear issues"
        >
          <Import size={16} />
          Issues
        </button>
      </form>
      {importing && (
        <IssueImportModal threadId={thread.id} projectId={thread.projectId} onClose={closeImport} />
      )}
    </div>
  );
}
