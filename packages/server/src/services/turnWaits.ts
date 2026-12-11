/** The longest wait_for_threads may block, which the agent's MCP call timeout must exceed. */
export const MAX_WAIT_SECONDS = 3600;

/**
 * Who is blocked in `wait_for_threads` on whom.
 *
 * A thread waiting on another holds its own turn open, so anything sent to it queues behind
 * that wait. Two threads waiting on each other would therefore never wake: the graph exists
 * to refuse the wait that would close a cycle.
 */
export class TurnWaits {
  private edges = new Map<string, Set<string>>();

  /** The chain of threads that leads from one of `targets` back to `waiter`, if any. */
  cycle(waiter: string, targets: readonly string[]): string[] | null {
    const seen = new Set<string>();
    const walk = (id: string, path: string[]): string[] | null => {
      if (id === waiter) {
        return path;
      }
      if (seen.has(id)) {
        return null;
      }
      seen.add(id);
      for (const next of this.edges.get(id) ?? []) {
        const found = walk(next, [...path, next]);
        if (found) {
          return found;
        }
      }
      return null;
    };
    for (const target of targets) {
      const found = walk(target, [target]);
      if (found) {
        return found;
      }
    }
    return null;
  }

  /** Record that `waiter` waits on `targets`; the returned function removes the record. */
  add(waiter: string, targets: readonly string[]): () => void {
    const set = new Set(targets);
    this.edges.set(waiter, set);
    return () => {
      if (this.edges.get(waiter) === set) {
        this.edges.delete(waiter);
      }
    };
  }

  waitingOn(waiter: string): string[] {
    return [...(this.edges.get(waiter) ?? [])];
  }
}
