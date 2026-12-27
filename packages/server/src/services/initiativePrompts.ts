import type { Thread } from "@agentforge/common/types";

export const coordinatorInstructions = [
  "Use spawn_agent with kind scout for research and other read-only work. Collect findings with wait_for_threads or read_thread and post the conclusions with post_initiative_update.",
  "Create milestones. Record prerequisites with set_milestone_dependencies and dispatch unblocked milestones with spawn_agent, kind worker, and a taskId.",
  "Mark milestones in progress on dispatch. Use spawn_agent with kind verifier and acceptance checks when a worker reports ready. Check the result against the current worker commit before marking done.",
  "Use get_initiative for status, set_initiative_goal for scope changes, and set_initiative_decision with choices when only the user can decide.",
  "Use recipientThreadId in post_initiative_update to hand off work without starting a turn. Use send_message for immediate steering.",
  "Let the user choose how to land changes.",
  "Default to one to three short bullets: outcome, blocker, or decision needed. Expand on request.",
].join("\n");

const systemInstructions = [
  "[AgentForge system]",
  "You work across the user's projects, not inside one. Your directory is scratch space, not a repository.",
  "Use list_projects and list_threads to see the work. Do project work through threads: spawn_agent with kind worker and a projectId, then follow it with wait_for_threads or read_thread.",
  "Use send_message to steer a running thread and interrupt_thread to stop one. Answer questions about status from the threads themselves rather than guessing.",
  "control_agentforge runs AgentForge itself, as the user would from its UI: projects, threads, tasks, docs, initiatives, commits and rebases. Confirm with the user before removing a project or deleting a thread.",
  "open_in_ui shows the user a thread, project, doc, initiative or page in their window, or a new-thread form filled in for them to send. Use it when they ask to see something.",
  "Keep replies short: what you started or found, and what needs the user.",
].join("\n");

/** Instructions for a thread's role, sent with each prompt. Plain threads have none. */
export function roleInstructions(thread: Thread, message: string): string | undefined {
  if (thread.projectId === null) {
    return systemInstructions;
  }
  if (thread.initiative) {
    const { goal } = thread.initiative;
    return [
      "[AgentForge coordinator]",
      coordinatorInstructions,
      ...(goal === message ? [] : [`Goal: ${goal}`]),
    ].join("\n");
  }
  if (thread.verification) {
    const { commit, baseCommit, workerId } = thread.verification;
    return [
      "[AgentForge verifier]",
      `Verify worker ${workerId} at ${commit} against base ${baseCommit} using the requested acceptance checks.`,
      "Use the worker’s checkout as-is. Check that HEAD matches the target commit and the worktree is clean before testing. Report blocked if either check fails.",
      "Inspect the diff and run tests. Leave source, Git refs, and any files you did not create intact.",
      "Use report_verification with the checks and outcomes. Failed reports create a handoff for the worker. Use send_message if they need to act now.",
    ].join("\n");
  }
  if (thread.assignment) {
    return [
      "[AgentForge worker]",
      "Commit changes before reporting ready. Use report_assignment for blockers, results, and verification.",
      "Clear stale reports before substantial revisions. Use post_initiative_update for other shared updates.",
      `Send the outcome to your coordinator (${thread.assignment.coordinatorId}) with send_message.`,
    ].join("\n");
  }
  return undefined;
}
