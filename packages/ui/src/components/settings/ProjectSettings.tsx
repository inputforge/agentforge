import { useState } from "react";
import type { FormEvent } from "react";

import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { Project } from "../../types";
import { Select } from "../ui/Select";
import { SettingsPanel } from "./SettingsPanel";

export function ProjectSettings({ project }: { project: Project }) {
  const branches = useStore((s) => s.branchesByProject[project.id]);
  const [draft, setDraft] = useState<{ name?: string; baseBranch?: string }>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const name = draft.name ?? project.name;
  const baseBranch = draft.baseBranch ?? project.baseBranch;
  const branchNames = [
    ...new Set([project.baseBranch, baseBranch, ...(branches?.map((branch) => branch.name) ?? [])]),
  ];
  const dirty = name.trim() !== project.name || baseBranch !== project.baseBranch;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || !name.trim() || saving) {
      return;
    }
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await api.projects.update(project.id, { name: name.trim(), baseBranch });
      setDraft({});
      setSaved(true);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsPanel title="Project details">
      <form onSubmit={(event) => void save(event)}>
        <fieldset disabled={saving} className="grid min-w-0 gap-4">
          <label className="flex flex-col gap-2 text-sm text-fg">
            Project name
            <input
              className="field"
              value={name}
              required
              onChange={(event) => {
                setDraft({ ...draft, name: event.target.value });
                setSaved(false);
              }}
            />
          </label>
          <label className="flex flex-col gap-2 text-sm text-fg">
            Default base branch
            <Select
              describedBy="project-base-help"
              value={baseBranch}
              options={branchNames.map((branch) => ({ label: branch, value: branch }))}
              onChange={(branch) => {
                setDraft({ ...draft, baseBranch: branch });
                setSaved(false);
              }}
            />
            <span id="project-base-help" className="text-fg-muted">
              Preselected when you create a worktree thread for this project.
            </span>
          </label>
          <div className="text-sm">
            <p className="mb-2 text-fg">Repository path</p>
            <p className="select-text break-all font-mono text-xs text-fg-muted">
              {project.localPath}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="btn-primary h-8 disabled:opacity-40"
              disabled={!dirty || !name.trim()}
            >
              {saving ? "Saving…" : "Save changes"}
            </button>
            {saved && (
              <span role="status" className="text-sm text-success">
                Changes saved.
              </span>
            )}
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </fieldset>
      </form>
    </SettingsPanel>
  );
}
