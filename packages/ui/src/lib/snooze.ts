const HOUR = 3_600_000;

function morning(now: number, days: number): number {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  date.setHours(9, 0, 0, 0);
  return date.getTime();
}

export function snoozeOptions(now: number): { label: string; until: number }[] {
  const daysToMonday = (8 - new Date(now).getDay()) % 7 || 7;
  return [
    { label: "For 1 hour", until: now + HOUR },
    { label: "For 3 hours", until: now + 3 * HOUR },
    { label: "Until tomorrow", until: morning(now, 1) },
    { label: "Until Monday", until: morning(now, daysToMonday) },
  ];
}
