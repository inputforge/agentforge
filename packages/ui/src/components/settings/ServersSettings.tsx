import { RotateCw, Trash2 } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";

import type { ServerEntry } from "@agentforge/common/ipc";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { IconButton } from "../layout/IconButton";
import { serverStatusView } from "../servers/serverStatus";
import { SettingsPanel } from "./SettingsPanel";

function ServerRow({ server }: { server: ServerEntry }) {
  const addNotification = useStore((s) => s.addNotification);
  const [confirming, setConfirming] = useState(false);
  const status = serverStatusView(server);

  async function run(work: () => Promise<unknown>) {
    try {
      await work();
    } catch (error) {
      addNotification({ message: (error as Error).message, type: "error" });
    }
  }

  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-line py-3 last:border-0">
      <span className={status.dot} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg-strong">{server.name}</p>
        <p className="truncate text-xs text-fg-muted" title={server.error ?? undefined}>
          {server.kind === "local" ? "This computer" : server.address} · {status.label}
          {server.status === "disconnected" && server.error ? ` · ${server.error}` : ""}
        </p>
      </div>
      {server.status === "disconnected" && (
        <IconButton
          icon={RotateCw}
          label="Reconnect now"
          onClick={() => void run(() => api.servers.reconnect(server.id))}
        />
      )}
      {server.kind === "remote" &&
        (confirming ? (
          <button
            type="button"
            className="btn-danger h-8"
            onMouseLeave={() => setConfirming(false)}
            onClick={() => void run(() => api.servers.remove(server.id))}
            title="Stops using this server here. Its agents keep running, and it keeps this device paired until it revokes it."
          >
            Remove
          </button>
        ) : (
          <IconButton icon={Trash2} label="Remove server" onClick={() => setConfirming(true)} />
        ))}
    </li>
  );
}

/** The servers this app uses, and pairing with a new one. */
export function ServersSettings() {
  const servers = useStore((s) => s.servers);
  const [link, setLink] = useState("");
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState("");
  const [paired, setPaired] = useState("");

  async function pair(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!link.trim() || pairing) {
      return;
    }
    setPairing(true);
    setError("");
    setPaired("");
    try {
      const server = await api.servers.pair(link.trim());
      setLink("");
      setPaired(`Paired with ${server.name}.`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setPairing(false);
    }
  }

  return (
    <>
      <SettingsPanel
        title="Servers"
        description="Where projects live and agents run. This computer always has one."
      >
        <ul aria-live="polite">
          {servers.map((server) => (
            <ServerRow key={server.id} server={server} />
          ))}
        </ul>
      </SettingsPanel>

      <SettingsPanel
        title="Connect to a server"
        description="On the other machine, turn on remote access and pair a device, or run `agentforge-server pair --host <address>`. Paste the link it gives you here."
      >
        <form onSubmit={(event) => void pair(event)}>
          <fieldset disabled={pairing} className="grid min-w-0 gap-3">
            <label className="flex flex-col gap-2 text-sm text-fg">
              Pairing link
              <input
                className="field font-mono"
                value={link}
                placeholder="agentforge://pair?…"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => setLink(event.target.value)}
              />
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                className="btn-primary h-8 disabled:opacity-40"
                disabled={!link.trim()}
              >
                {pairing ? "Pairing…" : "Pair"}
              </button>
              {paired && (
                <span role="status" className="text-sm text-success">
                  {paired}
                </span>
              )}
            </div>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <p className="text-sm text-fg-muted">
              Traffic to a server is end-to-end encrypted, and only paired devices can connect. A
              link works once and expires after ten minutes.
            </p>
          </fieldset>
        </form>
      </SettingsPanel>
    </>
  );
}
