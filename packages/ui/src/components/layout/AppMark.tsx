const INGOT = {
  waiting: "text-attention",
  running: "animate-status-pulse text-running",
  idle: "text-fg-faint",
};

/** The app icon's anvil, its horn a prompt. The ingot on it is as hot as the fleet is busy. */
export function AppMark({ state }: { state: keyof typeof INGOT }) {
  return (
    <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true" className="size-5 shrink-0">
      <path className="text-fg-strong" d="M0 12H19L28 17L19 22H16V24L21 28V30H3V28L8 24V22H0Z" />
      <path className={INGOT[state]} d="M6 2H18V10H6Z" />
    </svg>
  );
}
