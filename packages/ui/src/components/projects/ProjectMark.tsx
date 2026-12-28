import { clsx } from "clsx";
import type { Project } from "../../types";

const TINTS = [
  "bg-running-soft text-running",
  "bg-accent-soft text-accent",
  "bg-attention-soft text-attention",
  "bg-success-soft text-success",
  "bg-danger-soft text-danger",
];

/** The project id keeps two identically named checkouts distinguishable. */
export function ProjectMark({ project }: { project: Project }) {
  const words = project.name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").match(/[\p{L}\p{N}]+/gu) ?? [];
  const letters =
    words.length > 1
      ? words
          .slice(0, 2)
          .map((word) => Array.from(word)[0])
          .join("")
      : Array.from(words[0] ?? project.name)
          .slice(0, 2)
          .join("");
  let tint = 0;
  for (const char of project.id) tint = (tint * 31 + char.charCodeAt(0)) % TINTS.length;

  return (
    <span
      aria-hidden="true"
      className={clsx(
        "inline-flex size-5 shrink-0 items-center justify-center overflow-hidden rounded text-xs font-semibold",
        TINTS[tint],
      )}
    >
      {Array.from(letters.toUpperCase()).slice(0, 2).join("")}
    </span>
  );
}
