/** Preserve activity order among siblings. An archived or out-of-project parent is absent. */
export function threadTree<T extends { id: string; parentThreadId?: string }>(threads: T[]) {
  const ids = new Set(threads.map((t) => t.id));
  const groups = new Map<string | undefined, T[]>();
  for (const thread of threads) {
    const parent =
      thread.parentThreadId && ids.has(thread.parentThreadId) ? thread.parentThreadId : undefined;
    const children = groups.get(parent) ?? [];
    children.push(thread);
    groups.set(parent, children);
  }
  const result: { thread: T; depth: number }[] = [];
  const seen = new Set<string>();
  function visit(thread: T, depth: number) {
    if (seen.has(thread.id)) return;
    seen.add(thread.id);
    result.push({ thread, depth });
    for (const child of groups.get(thread.id) ?? []) visit(child, depth + 1);
  }
  for (const root of groups.get(undefined) ?? []) visit(root, 0);
  // A malformed cycle should neither hide conversations nor break the sidebar.
  for (const thread of threads) visit(thread, 0);
  return result;
}
