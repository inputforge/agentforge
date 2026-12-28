import { useCallback, useMemo, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { createPortal } from "react-dom";

import { MenuGroup } from "./MenuGroup";
import { Popover } from "./Popover";

interface Point {
  x: number;
  y: number;
}

export function useContextMenu() {
  const [point, setPoint] = useState<Point | null>(null);
  const origin = useRef<HTMLElement | null>(null);
  const open = useCallback((event: MouseEvent) => {
    event.preventDefault();
    origin.current = document.activeElement as HTMLElement | null;
    setPoint({ x: event.clientX, y: event.clientY });
  }, []);
  const close = useCallback(() => setPoint(null), []);
  return { point, origin, open, close };
}

export function ContextMenu({
  label,
  menu: { point, origin, close },
  children,
}: {
  label: string;
  menu: ReturnType<typeof useContextMenu>;
  children: (close: () => void) => ReactNode;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const style = useMemo(() => ({ left: point?.x, top: point?.y }), [point]);
  if (!point) return null;
  return createPortal(
    <>
      <span ref={anchor} aria-hidden="true" className="pointer-events-none fixed" style={style} />
      <Popover key={`${point.x},${point.y}`} anchor={anchor} open onClose={close}>
        <MenuGroup label={label} returnFocus={origin} close={close}>
          {children(close)}
        </MenuGroup>
      </Popover>
    </>,
    document.body,
  );
}
