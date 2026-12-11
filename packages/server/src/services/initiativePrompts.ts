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

export function initiativeInstructions(thread: Thread, message: string): string | undefined {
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
