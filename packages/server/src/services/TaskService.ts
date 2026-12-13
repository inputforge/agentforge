import { randomUUID } from "node:crypto";

import type {
  IssueImport,
  Task,
  TaskAssignee,
  TaskSource,
  TaskStatus,
} from "@agentforge/common/types";
import { taskStmts, threadStmts } from "../db/index.ts";
import { broadcastNotification } from "../api/broadcast.ts";

export const TASK_STATUSES: readonly TaskStatus[] = ["todo", "in_progress", "done"];

/** One entry of an ACP `plan` update. */
export interface PlanEntry {
  content: string;
  status: "pending" | "in_progress" | "completed";
}

const PLAN_STATUS: Record<PlanEntry["status"], TaskStatus> = {
  completed: "done",
  in_progress: "in_progress",
  pending: "todo",
};

interface NewTask {
  title: string;
  notes?: string;
  status?: TaskStatus;
  source: TaskSource;
  assignee?: TaskAssignee;
  externalRef?: string | null;
  externalUrl?: string | null;
}

export function requireTask(id: string): Task {
  const task = typeof id === "string" ? taskStmts.get(id) : null;
  if (!task) {
    throw new Error("task not found");
  }
  return task;
}

function requireStatus(status: TaskStatus): TaskStatus {
  if (!TASK_STATUSES.includes(status)) {
    throw new Error(`status must be one of: ${TASK_STATUSES.join(", ")}`);
  }
  return status;
}

/**
 * Task persistence plus the `tasks-updated` broadcast. Every write re-sends the thread's
 * whole list: lists are short, and a full replacement can never leave the board half-updated.
 */
class TaskService {
  create(threadId: string, input: NewTask): Task {
    const title = input.title?.trim();
    if (!title) {
      throw new Error("title is required");
    }
    if (!threadStmts.get(threadId)) {
      throw new Error("thread not found");
    }
    const now = Date.now();
    const id = randomUUID();
    taskStmts.insert({
      assignee: input.assignee ?? "agent",
      createdAt: now,
      externalRef: input.externalRef ?? null,
      externalUrl: input.externalUrl ?? null,
      id,
      notes: input.notes?.trim() ?? "",
      position: taskStmts.nextPosition(threadId),
      source: input.source,
      status: requireStatus(input.status ?? "todo"),
      threadId,
      title,
      updatedAt: now,
    });
    this.emit(threadId);
    return requireTask(id);
  }

  update(
    id: string,
    data: { title?: string; notes?: string; status?: TaskStatus; position?: number },
  ): Task {
    const task = requireTask(id);
    taskStmts.update(id, {
      notes: data.notes?.trim() ?? task.notes,
      position: typeof data.position === "number" ? data.position : task.position,
      status: data.status ? requireStatus(data.status) : task.status,
      title: data.title?.trim() || task.title,
    });
    this.emit(task.threadId);
    return requireTask(id);
  }

  setMilestoneDependencies(coordinatorId: string, id: string, prerequisites: string[]): Task {
    const coordinator = threadStmts.get(coordinatorId);
    if (!coordinator?.initiative || coordinator.archivedAt !== null) {
      throw new Error("Only an active initiative coordinator can set milestone dependencies.");
    }
    const milestones = new Map(
      taskStmts
        .listByThread(coordinatorId)
        .filter((task) => task.assignee === "agent")
        .map((task) => [task.id, task]),
    );
    const dependsOn = [...new Set(prerequisites)];
    if (!milestones.has(id) || dependsOn.some((prerequisite) => !milestones.has(prerequisite))) {
      throw new Error("Choose milestones from this initiative.");
    }

    const pending = [...dependsOn];
    const seen = new Set<string>();
    while (pending.length) {
      const prerequisite = pending.pop()!;
      if (prerequisite === id) {
        throw new Error("Milestone dependencies cannot form a cycle.");
      }
      if (seen.has(prerequisite)) continue;
      seen.add(prerequisite);
      pending.push(...(milestones.get(prerequisite)?.dependsOn ?? []));
    }

    taskStmts.setDependencies(id, dependsOn);
    this.emit(coordinatorId);
    return requireTask(id);
  }

  delete(id: string): void {
    const task = requireTask(id);
    taskStmts.delete(id);
    this.emit(task.threadId);
  }

  /**
   * Mirror an ACP `plan` update. Each update is the agent's complete plan, so plan tasks are
   * matched to entries by order: renamed entries keep their task, extra tasks are dropped.
   * Only plan tasks without an external ref are touched — plan-mode units keep theirs.
   */
  syncPlan(threadId: string, entries: PlanEntry[]): void {
    const existing = taskStmts
      .listByThread(threadId)
      .filter((task) => task.source === "plan" && task.externalRef === null);
    let position = taskStmts.nextPosition(threadId);

    entries.forEach((entry, index) => {
      const task = existing[index];
      const status = PLAN_STATUS[entry.status] ?? "todo";
      const title = entry.content.trim() || "(untitled)";
      if (task) {
        if (task.title !== title || task.status !== status) {
          taskStmts.update(task.id, { notes: task.notes, position: task.position, status, title });
        }
        return;
      }
      const now = Date.now();
      taskStmts.insert({
        assignee: "agent",
        createdAt: now,
        externalRef: null,
        externalUrl: null,
        id: randomUUID(),
        notes: "",
        position: position++,
        source: "plan",
        status,
        threadId,
        title,
        updatedAt: now,
      });
    });

    for (const stale of existing.slice(entries.length)) {
      taskStmts.delete(stale.id);
    }
    this.emit(threadId);
  }

  /** Replace a thread's plan-mode units with a freshly offered plan. */
  replacePlanUnits(threadId: string, units: { number: number; title: string; body: string }[]) {
    for (const task of taskStmts.listByThread(threadId)) {
      if (task.source === "plan" && task.externalRef?.startsWith("unit:")) {
        taskStmts.delete(task.id);
      }
    }
    let position = taskStmts.nextPosition(threadId);
    const now = Date.now();
    for (const unit of units) {
      taskStmts.insert({
        assignee: "agent",
        createdAt: now,
        externalRef: `unit:${unit.number}`,
        externalUrl: null,
        id: randomUUID(),
        notes: unit.body,
        position: position++,
        source: "plan",
        status: "todo",
        threadId,
        title: unit.title,
        updatedAt: now,
      });
    }
    this.emit(threadId);
  }

  importIssues(threadId: string, issues: IssueImport[]): Task[] {
    if (!Array.isArray(issues)) {
      throw new Error("issues must be a list");
    }
    const known = new Set(taskStmts.listByThread(threadId).map((task) => task.externalRef));
    const created: Task[] = [];
    for (const issue of issues) {
      const ref = `${issue.provider}:${issue.url}`;
      if (known.has(ref)) {
        continue;
      }
      known.add(ref);
      created.push(
        this.create(threadId, {
          externalRef: ref,
          externalUrl: issue.url,
          notes: issue.body,
          source: "issue",
          title: `${issue.key} ${issue.title}`,
        }),
      );
    }
    return created;
  }

  private emit(threadId: string): void {
    broadcastNotification({
      tasks: taskStmts.listByThread(threadId),
      threadId,
      type: "tasks-updated",
    });
  }
}

export const taskService = new TaskService();

/** What the agent is told when the user finishes a task it handed them. */
export function userTaskDonePrompt(task: Task): string {
  return `The user finished the task you handed them: ${task.title} (id ${task.id}). Carry on.`;
}

/** The prompt a task drag sends to its thread's agent. */
export function workOnTaskPrompt(task: Task): string {
  const lines = [`Work on this task: ${task.title}`];
  if (task.notes.trim()) {
    lines.push("", task.notes.trim());
  }
  if (task.externalUrl) {
    lines.push("", `Source: ${task.externalUrl}`);
  }
  lines.push(
    "",
    `When it is done, mark it done with the update_task tool (id ${task.id}), if you have it.`,
  );
  return lines.join("\n");
}
