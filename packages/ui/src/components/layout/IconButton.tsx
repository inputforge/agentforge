import { clsx } from "clsx";
import type { LucideIcon } from "lucide-react";
import type { Ref } from "react";

/** A square, icon-only action. `label` is its tooltip and accessible name. */
export function IconButton({
  icon: Icon,
  label,
  onClick,
  active,
  disabled,
  spin,
  buttonRef,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  /** A toggle that is on. */
  active?: boolean;
  disabled?: boolean;
  spin?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      className={clsx(
        "inline-flex size-7 flex-shrink-0 items-center justify-center rounded transition-colors disabled:opacity-40",
        active
          ? "bg-accent-soft text-accent"
          : "text-fg-muted not-disabled:hover:bg-hover not-disabled:hover:text-fg",
      )}
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-pressed={active}
    >
      <Icon size={16} className={spin ? "animate-spin" : undefined} />
    </button>
  );
}
