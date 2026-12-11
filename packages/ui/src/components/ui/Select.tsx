import { clsx } from "clsx";
import { Check, ChevronDown } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

import { Popover } from "./Popover";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  /** Secondary text on the right of the option, e.g. why it is disabled. */
  hint?: string;
  /** Tooltip, e.g. a full path. */
  title?: string;
  disabled?: boolean;
}

function nextEnabled<T extends string>(
  options: SelectOption<T>[],
  from: number,
  step: 1 | -1,
): number {
  for (let i = from + step; i >= 0 && i < options.length; i += step) {
    if (!options[i].disabled) {
      return i;
    }
  }
  return from;
}

function OptionRow<T extends string>({
  option,
  id,
  selected,
  active,
  onPick,
  onHover,
  index,
}: {
  option: SelectOption<T>;
  id: string;
  selected: boolean;
  active: boolean;
  onPick: (value: T) => void;
  onHover: (index: number) => void;
  index: number;
}) {
  const handleClick = useCallback(() => {
    if (!option.disabled) {
      onPick(option.value);
    }
  }, [onPick, option]);
  const handleMove = useCallback(() => {
    if (!option.disabled) {
      onHover(index);
    }
  }, [onHover, index, option.disabled]);
  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      aria-disabled={option.disabled}
      title={option.title}
      className={clsx(
        "flex items-center gap-2 h-7 pl-2 pr-3 rounded text-sm whitespace-nowrap cursor-default",
        option.disabled ? "opacity-40" : active ? "bg-hover text-fg-strong" : "text-fg",
      )}
      onClick={handleClick}
      onPointerMove={handleMove}
    >
      <span className="w-4 flex-shrink-0 text-accent">{selected && <Check size={16} />}</span>
      <span className="flex-1 truncate">{option.label}</span>
      {option.hint && <span className="text-xs text-fg-faint">{option.hint}</span>}
    </li>
  );
}

/**
 * A single-choice dropdown drawn in the app's own style (a native select renders the OS menu).
 * Keyboard: Enter/Space/arrows open; arrows, Home/End move; Enter picks; Escape/Tab close.
 */
export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  placeholder = "Choose…",
  disabled,
  compact,
  icon: Icon,
  className,
  title,
  id,
  describedBy,
}: {
  value: T | null;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  /** Accessible name, unless a wrapping <label> names it. */
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  /** 24px tall instead of 32px. */
  compact?: boolean;
  icon?: LucideIcon;
  className?: string;
  title?: string;
  id?: string;
  describedBy?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const selectedIndex = options.findIndex((o) => o.value === value);
  const current = selectedIndex === -1 ? null : options[selectedIndex];

  const show = useCallback(() => {
    setActive(selectedIndex === -1 ? nextEnabled(options, -1, 1) : selectedIndex);
    setOpen(true);
  }, [options, selectedIndex]);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => (open ? close() : show()), [open, close, show]);
  const pick = useCallback(
    (next: T) => {
      setOpen(false);
      trigger.current?.focus();
      if (next !== value) {
        onChange(next);
      }
    },
    [onChange, value],
  );

  useEffect(() => {
    if (open) {
      list.current?.focus();
    }
  }, [open]);
  useEffect(() => {
    if (open && active >= 0) {
      document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [open, active, listId]);

  const handleTriggerKey = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        show();
      }
    },
    [show],
  );
  const handleListKey = useCallback(
    (event: KeyboardEvent<HTMLUListElement>) => {
      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          setActive((i) => nextEnabled(options, i, 1));
          break;
        case "ArrowUp":
          event.preventDefault();
          setActive((i) => nextEnabled(options, i, -1));
          break;
        case "Home":
          event.preventDefault();
          setActive(nextEnabled(options, -1, 1));
          break;
        case "End":
          event.preventDefault();
          setActive(nextEnabled(options, options.length, -1));
          break;
        case "Enter":
        case " ":
          event.preventDefault();
          if (active >= 0 && !options[active]?.disabled) {
            pick(options[active].value);
          }
          break;
        case "Escape":
          // Handled here, not by the popover: the list is portaled, but React still bubbles
          // its keys to the trigger's ancestors (a composer form closes on Escape).
          event.preventDefault();
          event.stopPropagation();
          close();
          trigger.current?.focus();
          break;
        case "Tab":
          close();
          break;
      }
    },
    [options, active, pick, close],
  );

  return (
    <>
      <button
        ref={trigger}
        id={id}
        type="button"
        aria-label={label}
        aria-describedby={describedBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        title={title}
        disabled={disabled}
        className={clsx(
          "field flex items-center gap-2 px-2 py-0 text-sm text-left cursor-pointer disabled:cursor-default disabled:opacity-40",
          compact ? "h-6" : "h-8",
          open && "border-accent",
          className,
        )}
        onClick={toggle}
        onKeyDown={handleTriggerKey}
      >
        {Icon && <Icon size={16} className="flex-shrink-0 text-fg-faint" />}
        <span className={clsx("flex-1 min-w-0 truncate", !current && "text-fg-faint")}>
          {current?.label ?? placeholder}
        </span>
        <ChevronDown size={16} className="flex-shrink-0 text-fg-faint" />
      </button>
      <Popover anchor={trigger} open={open} onClose={close} matchWidth>
        <ul
          ref={list}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label={label}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          className="outline-none"
          onKeyDown={handleListKey}
        >
          {options.map((option, index) => (
            <OptionRow
              key={option.value}
              id={`${listId}-${index}`}
              index={index}
              option={option}
              selected={index === selectedIndex}
              active={index === active}
              onPick={pick}
              onHover={setActive}
            />
          ))}
        </ul>
      </Popover>
    </>
  );
}
