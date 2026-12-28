import { Ellipsis } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { clsx } from "clsx";

import { MenuGroup } from "./MenuGroup";
import { Popover } from "./Popover";

/** Compact group of ordinary buttons. Tab visits each control, arrows move between
 * commands and Escape returns to the trigger. */
export function ActionMenu({
  label,
  icon: Icon = Ellipsis,
  active,
  children,
}: {
  label: string;
  icon?: LucideIcon;
  active?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  return (
    <>
      <button
        type="button"
        ref={trigger}
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
        className={clsx(
          "inline-flex size-7 shrink-0 items-center justify-center rounded hover:bg-hover hover:text-fg",
          active ? "text-accent" : "text-fg-muted",
          open && "bg-hover",
        )}
      >
        <Icon size={16} />
      </button>
      <Popover anchor={trigger} open={open} onClose={close} align="end">
        <MenuGroup label={label} id={id} returnFocus={trigger} close={close}>
          {children(close)}
        </MenuGroup>
      </Popover>
    </>
  );
}
