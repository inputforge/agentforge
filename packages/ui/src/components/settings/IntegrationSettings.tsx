import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import type { IntegrationProvider } from "@agentforge/common/rpc";
import { api } from "../../lib/api";
import type { IntegrationConfig, LinearTeam } from "../../types";
import { Select } from "../ui/Select";
import { SettingsPanel } from "./SettingsPanel";

const primaryButton = "btn-primary h-8 disabled:opacity-40";
const secondaryButton = "btn-secondary h-8 disabled:opacity-40";

export function IntegrationSettings({
  serverId,
  provider,
  projectId,
}: {
  /** The server whose settings these are; a project's own server when `projectId` is set. */
  serverId: string;
  provider: IntegrationProvider;
  projectId: string | null;
}) {
  const [config, setConfig] = useState<IntegrationConfig>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    if (!loading) {
      return;
    }
    let active = true;
    void api.integrations.getConfig(serverId, provider, projectId).then(
      (value) => {
        if (active) {
          setConfig(value);
          setLoading(false);
        }
      },
      (error: Error) => {
        if (active) {
          setLoadError(error.message);
          setLoading(false);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [serverId, provider, projectId, loading]);

  if (!config) {
    return (
      <div className="card flex flex-col items-start gap-3 p-4 text-sm">
        {loading ? (
          <p role="status" className="text-fg-muted">
            Loading integration settings…
          </p>
        ) : (
          <>
            <p role="alert" className="text-danger">
              {loadError || "Could not load integration settings."}
            </p>
            <button type="button" className={secondaryButton} onClick={() => setLoading(true)}>
              Retry
            </button>
          </>
        )}
      </div>
    );
  }

  return (
    <IntegrationForm
      serverId={serverId}
      provider={provider}
      projectId={projectId}
      initialConfig={config}
    />
  );
}

function IntegrationForm({
  serverId,
  provider,
  projectId,
  initialConfig,
}: {
  serverId: string;
  provider: IntegrationProvider;
  projectId: string | null;
  initialConfig: IntegrationConfig;
}) {
  const [config, setConfig] = useState(initialConfig);
  const [token, setToken] = useState("");
  const [owner, setOwner] = useState(initialConfig.owner ?? "");
  const [repo, setRepo] = useState(initialConfig.repo ?? "");
  const [teamId, setTeamId] = useState(initialConfig.teamId ?? "");
  const [teams, setTeams] = useState<LinearTeam[]>();
  const [busy, setBusy] = useState<"token" | "source" | "reset" | "teams">();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const github = provider === "github";
  const global = projectId === null;
  const fieldsChanged = github
    ? owner.trim() !== (config.owner ?? "") || repo.trim() !== (config.repo ?? "")
    : teamId !== (config.teamId ?? "");
  const hasOverrides = config.overrides.length > 0;
  const canSaveSource =
    (fieldsChanged || (!global && !hasOverrides)) && (!github || (!!owner.trim() && !!repo.trim()));

  async function run(
    action: NonNullable<typeof busy>,
    operation: () => Promise<void>,
    success = "",
  ) {
    if (busy) {
      return;
    }
    setBusy(action);
    setError("");
    setNotice("");
    try {
      await operation();
      setNotice(success);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(undefined);
    }
  }

  function updateSource(value: IntegrationConfig) {
    setConfig(value);
    setOwner(value.owner ?? "");
    setRepo(value.repo ?? "");
    setTeamId(value.teamId ?? "");
  }

  function submitToken(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (token.trim()) {
      void run(
        "token",
        async () => {
          await api.integrations.saveConfig(serverId, provider, { pat: token.trim() }, null);
          setConfig({ ...config, hasPat: true });
          setToken("");
        },
        "Token saved.",
      );
    }
  }

  function submitSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSaveSource) {
      void run(
        "source",
        async () => {
          const data: Record<string, string> = github
            ? { owner: owner.trim(), repo: repo.trim() }
            : { teamId };
          await api.integrations.saveConfig(serverId, provider, data, projectId);
          updateSource(await api.integrations.getConfig(serverId, provider, projectId));
        },
        "Changes saved.",
      );
    }
  }

  const knownTeam = teams?.find((team) => team.id === teamId);
  const resetLabel = global ? "Clear default" : "Use inherited values";
  const showReset = global
    ? !!(github ? config.owner || config.repo : config.teamId)
    : hasOverrides;
  let sourceDescription = global ? "Projects inherit this default." : "Using inherited values.";
  if (!global && hasOverrides) {
    sourceDescription = "This project has an override.";
  } else if (!global && github) {
    sourceDescription = "Uses the app default or values detected from the GitHub remote.";
  }

  return (
    <>
      {global && (
        <SettingsPanel
          title="Account credential"
          description="Shared by all projects."
          action={
            config.hasPat && (
              <button
                type="button"
                className="btn-danger h-8 disabled:opacity-40"
                disabled={!!busy}
                onClick={() =>
                  void run(
                    "token",
                    async () => {
                      await api.integrations.disconnectAccount(serverId, provider);
                      setConfig({ ...config, hasPat: false });
                      setTeams(undefined);
                    },
                    "Token removed.",
                  )
                }
              >
                {busy === "token" ? "Disconnecting…" : "Disconnect"}
              </button>
            )
          }
        >
          {config.hasPat ? (
            <p className="text-sm text-success">Token saved</p>
          ) : (
            <form onSubmit={submitToken} className="grid gap-3">
              <label className="grid gap-2 text-sm text-fg">
                {github ? "Personal access token" : "Personal API key"}
                <input
                  type="password"
                  autoComplete="off"
                  className="field"
                  aria-describedby="integration-token-help"
                  value={token}
                  disabled={!!busy}
                  onChange={(event) => setToken(event.target.value)}
                />
              </label>
              <p id="integration-token-help" className="text-sm text-fg-muted">
                {github
                  ? "Create a token with access to the repositories and issues you want to import."
                  : "Create a personal API key in Linear under Settings → API."}
              </p>
              <button
                type="submit"
                className={`${primaryButton} justify-self-start`}
                disabled={!!busy || !token.trim()}
              >
                {busy === "token" ? "Saving…" : "Save token"}
              </button>
            </form>
          )}
        </SettingsPanel>
      )}

      <SettingsPanel
        title={github ? "Issue repository" : "Issue team"}
        description={sourceDescription}
        action={
          showReset && (
            <button
              type="button"
              className={secondaryButton}
              disabled={!!busy}
              onClick={() =>
                void run(
                  "reset",
                  async () => {
                    await api.integrations.deleteConfig(serverId, provider, projectId);
                    updateSource(await api.integrations.getConfig(serverId, provider, projectId));
                  },
                  global ? "Default cleared." : "Inherited values restored.",
                )
              }
            >
              {busy === "reset" ? "Resetting…" : resetLabel}
            </button>
          )
        }
      >
        <form onSubmit={submitSource} className="grid gap-4">
          {github ? (
            <div className="grid gap-3 lg:grid-cols-2">
              <label className="grid min-w-0 gap-2 text-sm text-fg">
                Owner
                <input
                  className="field"
                  value={owner}
                  disabled={!!busy}
                  onChange={(event) => setOwner(event.target.value)}
                />
              </label>
              <label className="grid min-w-0 gap-2 text-sm text-fg">
                Repository
                <input
                  className="field"
                  value={repo}
                  disabled={!!busy}
                  onChange={(event) => setRepo(event.target.value)}
                />
              </label>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <label className="grid min-w-0 flex-1 basis-48 gap-2 text-sm text-fg">
                  Team
                  <Select
                    value={teamId}
                    disabled={!!busy}
                    options={[
                      { label: "All teams", value: "" },
                      ...(teamId && !knownTeam
                        ? [{ label: `Saved team (${teamId})`, value: teamId }]
                        : []),
                      ...(teams ?? []).map((team) => ({
                        label: `${team.name} · ${team.key}`,
                        value: team.id,
                      })),
                    ]}
                    onChange={setTeamId}
                  />
                </label>
                <button
                  type="button"
                  className={secondaryButton}
                  disabled={!!busy || !config.hasPat}
                  onClick={() =>
                    void run("teams", async () =>
                      setTeams(await api.integrations.linear.listTeams(serverId)),
                    )
                  }
                >
                  {busy === "teams" ? "Loading teams…" : teams ? "Refresh teams" : "Load teams"}
                </button>
              </div>
              {!config.hasPat && (
                <p className="text-sm text-fg-muted">
                  Save a Linear API key in App settings to load teams.
                </p>
              )}
              {teams?.length === 0 && (
                <p role="status" className="text-sm text-fg-muted">
                  No teams returned by Linear.
                </p>
              )}
            </>
          )}
          <button
            type="submit"
            className={`${primaryButton} justify-self-start`}
            disabled={!!busy || !canSaveSource}
          >
            {busy === "source" ? "Saving…" : global ? "Save default" : "Save override"}
          </button>
        </form>
      </SettingsPanel>
      {!global && github && !config.hasPat && (
        <p className="text-sm text-fg-muted">
          Save a GitHub token in App settings to import issues.
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </>
  );
}
