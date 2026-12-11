import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { Task } from "@agentforge/common/types";
import { taskStmts } from "../db/index.ts";
import { failure, text } from "./mcpResults.ts";
import { TASK_STATUSES, taskService } from "./TaskService.ts";

const statusSchema = z.enum(TASK_STATUSES as [Task["status"], ...Task["status"][]]);

export function briefTask(task: Task) {
  return {
    ...(task.dependsOn && { dependsOn: task.dependsOn }),
    id: task.id,
    notes: task.notes,
    source: task.source,
    status: task.status,
    title: task.title,
  };
}

/** The task tools, bound to one thread, so the agent's tasks show up on the board. */
export function registerTaskTools(server: McpServer, threadId: string): void {
  server.registerTool(
    "list_tasks",
    {
      description: "List this thread's tasks on the AgentForge board, with their ids and statuses.",
      inputSchema: z.object({}),
    },
    () => text(taskStmts.listByThread(threadId).map(briefTask)),
  );

  server.registerTool(
    "create_task",
    {
      description:
        "Add a task to this thread's AgentForge board. Use it to break work into steps " +
        "the user can follow and reorder.",
      inputSchema: z.object({
        notes: z.string().optional().describe("Details, acceptance criteria"),
        status: statusSchema.optional(),
        title: z.string().min(1),
      }),
    },
    ({ notes, status, title }) =>
      text(briefTask(taskService.create(threadId, { notes, source: "agent", status, title }))),
  );

  server.registerTool(
    "update_task",
    {
      description:
        "Update a task on this thread's AgentForge board: mark it in_progress when you " +
        "start it and done when it is finished.",
      inputSchema: z.object({
        id: z.string(),
        notes: z.string().optional(),
        status: statusSchema.optional(),
        title: z.string().optional(),
      }),
    },
    ({ id, notes, status, title }) => {
      const task = taskStmts.get(id);
      if (!task || task.threadId !== threadId) {
        return failure(`No task ${id} in this thread. Call list_tasks for valid ids.`);
      }
      return text(briefTask(taskService.update(id, { notes, status, title })));
    },
  );
}
