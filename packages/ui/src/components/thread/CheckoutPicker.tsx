import { FolderGit2 } from "lucide-react";
import { useId } from "react";

import { useStore } from "../../store";
import type { ThreadMode } from "../../types";
import { Select } from "../ui/Select";
import type { SelectOption } from "../ui/Select";

const CHECKOUT_OPTIONS: SelectOption<ThreadMode>[] = [
  { label: "Current checkout", value: "local" },
  { label: "New worktree", value: "worktree" },
];

export function WorktreeStartPoint({
  projectId,
  value,
  placeholder,
  onChange,
}: {
  projectId: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  const suggestionsId = useId();
  const branches = useStore((s) => s.branchesByProject[projectId]);

  return (
    <>
      <input
        aria-label="Worktree start point"
        autoComplete="off"
        className="field w-48 max-w-full"
        list={suggestionsId}
        placeholder={placeholder}
        title="Git branch, tag, or commit for the new worktree"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <datalist id={suggestionsId}>
        {branches?.map(({ name }) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </>
  );
}

export function CheckoutPicker({
  mode,
  onModeChange,
  projectId,
  defaultBase,
  startPoint,
  onStartPointChange,
}: {
  mode: ThreadMode;
  onModeChange: (mode: ThreadMode) => void;
  projectId?: string;
  defaultBase?: string;
  startPoint: string;
  onStartPointChange: (value: string) => void;
}) {
  const empty = useStore((s) => projectId && s.hasCommits[projectId] === false);
  const options = empty
    ? CHECKOUT_OPTIONS.map((option) =>
        option.value === "worktree"
          ? { ...option, disabled: true, hint: "Requires a commit" }
          : option,
      )
    : CHECKOUT_OPTIONS;
  return (
    <>
      <Select
        compact
        icon={FolderGit2}
        label="Checkout"
        className="w-auto min-w-0 max-w-48"
        value={mode}
        options={options}
        onChange={onModeChange}
      />
      {mode === "worktree" && projectId && (
        <WorktreeStartPoint
          projectId={projectId}
          placeholder={defaultBase ?? "Git start point"}
          value={startPoint}
          onChange={onStartPointChange}
        />
      )}
    </>
  );
}
