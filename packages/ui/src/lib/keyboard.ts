/** Whether a key press belongs to a text field rather than a page shortcut. */
export function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName))
  );
}

/** A bare key press (no modifiers) outside a text field: what page shortcuts listen for. */
export function isPageShortcut(event: KeyboardEvent): boolean {
  return !event.metaKey && !event.ctrlKey && !event.altKey && !isTypingTarget(event.target);
}
