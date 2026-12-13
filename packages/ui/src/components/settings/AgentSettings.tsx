import { useAgentExecutables } from "../../hooks/useAgentExecutables";
import { SettingsPanel } from "./SettingsPanel";

export function AgentSettings({ serverId }: { serverId: string }) {
  const { executables, refresh } = useAgentExecutables(serverId);

  return (
    <SettingsPanel
      title="Agent executables"
      description="Where this server finds the agents it runs for new threads."
      action={
        <button
          type="button"
          className="btn-secondary h-8 disabled:opacity-40"
          disabled={!executables}
          onClick={refresh}
        >
          Refresh
        </button>
      }
    >
      <dl className="grid gap-4 text-sm" aria-live="polite">
        {[
          { label: "Claude Code", status: executables?.claude },
          { label: "Codex", status: executables?.codex },
          { label: "Antigravity", status: executables?.antigravity },
        ].map(({ label, status }) => (
          <div key={label} className="grid gap-2 border-b border-line pb-4 last:border-0 last:pb-0">
            <dt className="font-medium text-fg-strong">{label}</dt>
            <dd className="grid gap-1">
              {status?.path ? (
                <>
                  <span className="text-success">Executable found</span>
                  <code className="select-text break-all font-mono text-xs text-fg-muted">
                    {status.path}
                  </code>
                </>
              ) : (
                <span className="text-fg-muted">{status?.detail ?? "Checking executable…"}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </SettingsPanel>
  );
}
