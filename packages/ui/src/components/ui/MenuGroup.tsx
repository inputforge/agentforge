import { useCallback, useLayoutEffect, useRef } from "react";
import type { FocusEvent, KeyboardEvent, ReactNode, RefObject } from "react";

function handleKey(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const buttons = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
  );
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  const step = event.key === "ArrowDown" ? 1 : -1;
  buttons[(index + step + buttons.length) % buttons.length]?.focus();
}

export function MenuGroup({
  label,
  id,
  returnFocus,
  close,
  children,
}: {
  label: string;
  id?: string;
  returnFocus: RefObject<HTMLElement | null>;
  close: () => void;
  children: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = body.current;
    const target = returnFocus.current;
    panel?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    return () => {
      if (panel?.contains(document.activeElement)) target?.focus();
    };
  }, [returnFocus]);
  const onBlur = useCallback(
    (event: FocusEvent<HTMLDivElement>) => {
      if (
        event.relatedTarget &&
        event.relatedTarget !== returnFocus.current &&
        !event.currentTarget.contains(event.relatedTarget)
      )
        close();
    },
    [close, returnFocus],
  );
  return (
    <div
      role="group"
      id={id}
      aria-label={label}
      ref={body}
      onKeyDown={handleKey}
      onBlur={onBlur}
      className="flex min-w-44 flex-col [&>button]:justify-start"
    >
      {children}
    </div>
  );
}

export function MenuDivider() {
  return <div role="separator" className="mx-2 my-1 border-t border-line" />;
}
