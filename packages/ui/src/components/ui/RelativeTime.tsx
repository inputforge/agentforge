import { memo, useSyncExternalStore } from "react";
import { relativeTime } from "../../lib/relativeTime";

// One clock for every row. Only labels whose displayed age changed need to render.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval>;

function subscribe(refresh: () => void) {
  if (listeners.size === 0) {
    timer = setInterval(() => {
      for (const listener of listeners) listener();
    }, 60_000);
  }
  listeners.add(refresh);
  return () => {
    listeners.delete(refresh);
    if (listeners.size === 0) clearInterval(timer);
  };
}

export const RelativeTime = memo(function RelativeTime({ at }: { at: number }) {
  const label = useSyncExternalStore(subscribe, () => relativeTime(at));
  const date = new Date(at);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString()}>
      {label}
    </time>
  );
});
