import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { unfinishedPrerequisites } from "@agentforge/common/milestones";
import { taskStmts, threadStmts } from "../db/index.ts";
import {
  acknowledgeInitiativeHandoff,
  activityThread,
  handoffFor,
  initiativeIdForThread,
  listInitiativeActivity,
  listThreadHandoffs,
  recordInitiativeActivity,
} from "./initiativeActivity.ts";
import { coordinatorInstructions } from "./initiativePrompts.ts";
import { GitWorktreeManager } from "./GitWorktreeManager.ts";
import { failure, text } from "./mcpResults.ts";
import { projectDocs } from "./ProjectDocService.ts";
import { briefTask } from "./taskTools.ts";
import { taskService } from "./TaskService.ts";
import { requireThread, type ThreadService } from "./ThreadService.ts";
import { threadSessions } from "./ThreadSessionManager.ts";

const DIFF_PAGE_SIZE = 12_000;

export function registerInitiativeTools(
  server: McpServer,
  threadId: string,
  threads: ThreadService,
): void {
  server.registerTool(
    "start_initiative",
    {
      description:
        "When the user asks you to coordinate a project outcome, make this conversation the initiative’s coordinator and open its live overview. Keep the existing conversation and any tasks.",
      inputSchema: z.object({
        goal: z.string().trim().min(1),
        title: z.string().trim().min(1).max(72).optional(),
      }),
    },
    ({ goal, title }) => {
      const coordinator = threads.startInitiative(threadId, goal, title);
      return text({
        goal,
        threadId: coordinator.id,
        instructions: coordinatorInstructions,
      });
    },
  );

  server.registerTool(
    "get_initiative",
    {
      description:
        "Read your initiative’s goal, milestones, decision, and worker reports, including archived assignments. Use this to answer the user’s questions about progress.",
      inputSchema: z.object({}),
    },
    () => {
      const coordinator = threads.requireCoordinator(threadId);
      const tasks = taskStmts.listByThread(threadId).filter((task) => task.assignee === "agent");
      const milestones = new Map(tasks.map((task) => [task.id, task]));
      return text({
        ...coordinator.initiative,
        milestones: tasks.map((task) =>
          Object.assign(briefTask(task), {
            blockedBy: unfinishedPrerequisites(task, milestones).map(({ id }) => id),
          }),
        ),
        title: coordinator.title,
        verifications: threadStmts.listVerifiers(threadId).map((verifier) =>
          Object.assign({}, verifier.verification, {
            archived: verifier.archivedAt !== null,
            status: threadSessions.isBusy(verifier.id) ? "running" : verifier.status,
            threadId: verifier.id,
          }),
        ),
        workers: threadStmts.listAssignments(threadId).map((worker) => ({
          archived: worker.archivedAt !== null,
          baseBranch: worker.baseBranch,
          report: worker.assignment?.report,
          status: threadSessions.isBusy(worker.id) ? "running" : worker.status,
          taskId: worker.assignment?.taskId,
          threadId: worker.id,
          title: worker.title,
        })),
      });
    },
  );

  server.registerTool(
    "set_milestone_dependencies",
    {
      description:
        "Replace a milestone's prerequisites with other milestones from this initiative. Pass an empty list to clear the dependencies.",
      inputSchema: z.object({
        taskId: z.string().min(1),
        dependsOn: z.array(z.string().min(1)),
      }),
    },
    ({ taskId, dependsOn }) =>
      text(briefTask(taskService.setMilestoneDependencies(threadId, taskId, dependsOn))),
  );

  server.registerTool(
    "list_initiative_activity",
    {
      description:
        "Read the latest shared initiative posts. Set pendingForMe to read unacknowledged handoffs addressed to you. Pass nextBefore as before for older entries.",
      inputSchema: z.object({
        before: z.number().int().positive().optional(),
        pendingForMe: z.boolean().optional(),
      }),
    },
    ({ before, pendingForMe }) => {
      const caller = requireThread(threadId);
      if (pendingForMe) return text(listThreadHandoffs(caller, before));
      const coordinatorId = initiativeIdForThread(caller) ?? caller.id;
      threads.requireCoordinator(coordinatorId);
      return text(listInitiativeActivity(coordinatorId, before));
    },
  );

  server.registerTool(
    "post_initiative_update",
    {
      description:
        "Record an update on the shared initiative feed without prompting anyone. " +
        "Coordinators can post research findings and review results with the source threadId. " +
        "Use docId to link a shared project document. Pass recipientThreadId to give that initiative member a handoff to acknowledge.",
      inputSchema: z.object({
        body: z.string().trim().min(1).max(4000),
        docId: z.string().min(1).optional(),
        kind: z.enum(["update", "research-finding", "review-result"]).default("update"),
        recipientThreadId: z.string().min(1).optional(),
        threadId: z.string().min(1).optional(),
      }),
    },
    ({ body, docId, kind, recipientThreadId, threadId: sourceId }) => {
      const caller = requireThread(threadId);
      if (caller.archivedAt !== null) throw new Error("This thread is archived.");
      const coordinator = threads.requireCoordinator(initiativeIdForThread(caller) ?? caller.id);
      if (!caller.initiative && (kind !== "update" || (sourceId && sourceId !== caller.id))) {
        throw new Error("Only the coordinator can post an update on behalf of another thread.");
      }
      const recipient = recipientThreadId ? requireThread(recipientThreadId) : undefined;
      if (
        recipient &&
        (recipient.id === caller.id ||
          recipient.archivedAt !== null ||
          recipient.projectId !== coordinator.projectId ||
          initiativeIdForThread(recipient) !== coordinator.id)
      ) {
        throw new Error("Choose another active thread in this initiative.");
      }
      if (kind !== "update" && !sourceId) throw new Error("Choose a source thread.");
      const source =
        sourceId && kind === "review-result"
          ? threads.requireInitiativeWorker(coordinator.id, sourceId)
          : sourceId
            ? requireThread(sourceId)
            : caller;
      if (source.projectId !== coordinator.projectId) {
        throw new Error("The source thread must be in this project.");
      }
      const doc = docId ? projectDocs.read(coordinator.projectId, docId) : undefined;
      const id = recordInitiativeActivity({
        ...activityThread(source),
        ...(doc && { docId: doc.id, docTitle: doc.title }),
        author: caller.title,
        body,
        coordinatorId: coordinator.id,
        kind,
        ...(recipient && { recipient: handoffFor(recipient) }),
      });
      return text({ activityId: id, posted: true });
    },
  );

  server.registerTool(
    "acknowledge_initiative_handoff",
    {
      description:
        "Acknowledge that you have taken responsibility for a handoff addressed to your thread.",
      inputSchema: z.object({ activityId: z.number().int().positive() }),
    },
    ({ activityId }) => {
      acknowledgeInitiativeHandoff(activityId, threadId);
      return text({ acknowledged: true, activityId });
    },
  );

  server.registerTool(
    "set_initiative_goal",
    {
      description:
        "Update the goal shown in your initiative overview when the user changes the desired outcome or scope.",
      inputSchema: z.object({ goal: z.string().trim().min(1) }),
    },
    ({ goal }) => text(threads.setInitiativeGoal(threadId, goal).initiative),
  );

  server.registerTool(
    "set_initiative_decision",
    {
      description:
        "Ask the user a decision question with concrete answer buttons and a custom reply field. Pass null to withdraw an obsolete question. AgentForge closes it when the answer is sent to you.",
      inputSchema: z.object({
        decision: z
          .object({
            question: z.string().trim().min(1).max(1000),
            options: z
              .array(
                z.object({
                  label: z.string().trim().min(1).max(100),
                  description: z.string().trim().min(1).max(240).optional(),
                }),
              )
              .min(1)
              .max(5),
          })
          .nullable(),
      }),
    },
    ({ decision }) => {
      return text({
        decision: threads.setInitiativeDecision(threadId, decision).initiative?.decision,
      });
    },
  );

  server.registerTool(
    "report_assignment",
    {
      description:
        "Publish an assignment update to the initiative overview. For ready, summarize the result and what was verified. " +
        "For blocked, summarize what is needed to proceed. A coordinator must pass its worker's threadId.",
      inputSchema: z.object({
        report: z
          .object({
            status: z.enum(["blocked", "ready"]),
            summary: z.string().trim().min(1).max(2000),
          })
          .nullable(),
        threadId: z.string().optional(),
      }),
    },
    ({ report, threadId: workerId }) => {
      try {
        const worker = threads.reportAssignment(threadId, workerId ?? threadId, report);
        return text({ report: worker.assignment?.report, threadId: worker.id });
      } catch (error) {
        return failure((error as Error).message);
      }
    },
  );

  server.registerTool(
    "report_verification",
    {
      description:
        "Publish the verifier's independent outcome to the initiative. Include the checks run and their results, or explain why verification was blocked.",
      inputSchema: z.object({
        outcome: z.enum(["passed", "failed", "blocked"]),
        summary: z.string().trim().min(1).max(4000),
      }),
    },
    async (report) => text((await threads.reportVerification(threadId, report)).verification),
  );

  server.registerTool(
    "review_assignment",
    {
      description:
        "Read the Git diff and report for a worker in your initiative. Omit patchOffset for changed-file summary. Use patchOffset: 0 to read the patch, then use nextPatchOffset for further pages.",
      inputSchema: z.object({
        patchOffset: z.number().int().nonnegative().optional(),
        threadId: z.string(),
      }),
    },
    async ({ patchOffset, threadId: workerId }) => {
      const worker = threads.requireInitiativeWorker(threadId, workerId);
      const git = new GitWorktreeManager(worker.cwd);
      const diff = await git.getDiff(worker.cwd, worker.baseBranch);
      if (patchOffset !== undefined) {
        const patch = [diff.raw, diff.generatedRaw].filter(Boolean).join("\n");
        const end = patchOffset + DIFF_PAGE_SIZE;
        return text({
          nextPatchOffset: end < patch.length ? end : null,
          patch: patch.slice(patchOffset, end),
        });
      }
      const { commit } = await git.resolveWorktreeBase("HEAD");
      return text({
        aheadCount: diff.aheadCount,
        baseBranch: worker.baseBranch,
        changedFileCount: diff.files.length,
        files: diff.files
          .slice(0, 50)
          .map(({ additions, deletions, path }) => ({ additions, deletions, path })),
        hasGeneratedChanges: !!diff.generatedRaw,
        headCommit: commit,
        hasUncommittedChanges: await git.hasUncommittedChanges(worker.cwd),
        isDiverged: diff.isDiverged,
        report: worker.assignment?.report,
      });
    },
  );
}
