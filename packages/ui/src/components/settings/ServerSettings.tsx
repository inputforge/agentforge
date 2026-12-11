import { Copy, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import type { ServerEntry } from "@agentforge/common/ipc";
import type { PairedDevice, PairingInvite, ServerInfo } from "@agentforge/common/rpc";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import { IconButton } from "../layout/IconButton";
import { SettingsPanel } from "./SettingsPanel";

const DEFAULT_REMOTE_HOST = "0.0.0.0";
const DEFAULT_REMOTE_PORT = 7420;

/** The host part of a `host:port` or `[v6]:port` address. */
function addressHost(address: string | null): string | null {
  if (!address) {
    return null;
  }
  const bracketed = /^\[(.+)\]:\d+$/.exec(address);
  return bracketed ? bracketed[1] : address.replace(/:\d+$/, "");
}

const formatTime = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function NameForm({ serverId, info }: { serverId: string; info: ServerInfo }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const name = draft ?? info.name;
  const dirty = name.trim() !== info.name;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || !name.trim() || saving) {
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api.server.rename(serverId, name.trim());
      setDraft(null);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsPanel title="Server details">
      <form onSubmit={(event) => void save(event)}>
        <fieldset disabled={saving} className="grid min-w-0 gap-4">
          <label className="flex flex-col gap-2 text-sm text-fg">
            Name
            <input
              className="field"
              value={name}
              required
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-fg-muted">Machine</dt>
            <dd className="truncate text-fg">
              {info.hostname} · {info.platform}
            </dd>
            <dt className="text-fg-muted">Version</dt>
            <dd className="text-fg">{info.version}</dd>
            <dt className="text-fg-muted">Fingerprint</dt>
            <dd className="select-text font-mono text-xs leading-5 text-fg">{info.id}</dd>
          </dl>
          <div>
            <button type="submit" className="btn-primary h-8 disabled:opacity-40" disabled={!dirty}>
              {saving ? "Saving…" : "Save"}
            </button>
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

function RemoteAccessForm({ serverId, info }: { serverId: string; info: ServerInfo }) {
  const [enabled, setEnabled] = useState(info.remoteAccess !== null);
  const [host, setHost] = useState(info.remoteAccess?.host ?? DEFAULT_REMOTE_HOST);
  const [port, setPort] = useState(String(info.remoteAccess?.port ?? DEFAULT_REMOTE_PORT));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const current = info.remoteAccess;
  const portNumber = Number(port);
  const validPort = Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65_536;
  const dirty = enabled
    ? current === null || current.host !== host.trim() || current.port !== portNumber
    : current !== null;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || saving || (enabled && (!host.trim() || !validPort))) {
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api.server.setRemoteAccess(
        serverId,
        enabled ? { host: host.trim(), port: portNumber } : null,
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsPanel
      title="Remote access"
      description="Lets paired devices on the network use this server. Changing it disconnects them; they reconnect on their own."
    >
      <form onSubmit={(event) => void save(event)}>
        <fieldset disabled={saving} className="grid min-w-0 gap-4">
          <label className="flex items-center gap-2 text-sm text-fg">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            Accept connections from paired devices
          </label>
          {enabled && (
            <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
              <label className="flex flex-col gap-2 text-sm text-fg">
                Listen address
                <input
                  className="field font-mono"
                  value={host}
                  spellCheck={false}
                  onChange={(event) => setHost(event.target.value)}
                />
              </label>
              <label className="flex flex-col gap-2 text-sm text-fg">
                Port
                <input
                  className="field font-mono"
                  inputMode="numeric"
                  value={port}
                  aria-invalid={!validPort}
                  onChange={(event) => setPort(event.target.value)}
                />
              </label>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              className="btn-primary h-8 disabled:opacity-40"
              disabled={!dirty || (enabled && (!host.trim() || !validPort))}
            >
              {saving ? "Applying…" : "Apply"}
            </button>
            <span role="status" className="text-sm text-fg-muted">
              {current ? `Listening on ${current.host}:${current.port}` : "Off"}
            </span>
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

function InviteForm({ server, info }: { server: ServerEntry; info: ServerInfo }) {
  const addNotification = useStore((s) => s.addNotification);
  const [host, setHost] = useState(addressHost(server.address) ?? info.hostname);
  const [invite, setInvite] = useState<PairingInvite | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!host.trim() || creating) {
      return;
    }
    setCreating(true);
    setError("");
    try {
      setInvite(await api.devices.invite(server.id, host.trim()));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setCreating(false);
    }
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      addNotification({ message: "Pairing link copied.", type: "info" });
    } catch (failure) {
      addNotification({ message: (failure as Error).message, type: "error" });
    }
  }

  return (
    <SettingsPanel
      title="Pair a device"
      description="Makes a one-time link that another AgentForge pastes under Settings → Servers."
    >
      <form onSubmit={(event) => void create(event)}>
        <fieldset disabled={creating || !info.remoteAccess} className="grid min-w-0 gap-4">
          {!info.remoteAccess && (
            <p className="text-sm text-fg-muted">Turn on remote access first.</p>
          )}
          <label className="flex flex-col gap-2 text-sm text-fg">
            Address the device reaches this server at
            <input
              className="field font-mono"
              value={host}
              spellCheck={false}
              onChange={(event) => setHost(event.target.value)}
            />
          </label>
          <div>
            <button
              type="submit"
              className="btn-secondary h-8 disabled:opacity-40"
              disabled={!host.trim()}
            >
              {creating ? "Creating…" : "Create link"}
            </button>
          </div>
          {invite && (
            <div className="grid gap-2">
              <div className="flex items-center gap-2">
                <code className="field min-w-0 flex-1 select-all truncate font-mono text-xs leading-8">
                  {invite.link}
                </code>
                <IconButton icon={Copy} label="Copy link" onClick={() => void copy(invite.link)} />
              </div>
              <p className="text-sm text-fg-muted">
                Works once, until {formatTime(invite.expiresAt)}. Anyone with it can pair, so send
                it privately.
              </p>
            </div>
          )}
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

function DeviceRow({ serverId, device }: { serverId: string; device: PairedDevice }) {
  const addNotification = useStore((s) => s.addNotification);
  const [confirming, setConfirming] = useState(false);

  async function revoke() {
    try {
      await api.devices.revoke(serverId, device.id);
    } catch (failure) {
      addNotification({ message: (failure as Error).message, type: "error" });
    }
  }

  return (
    <li className="flex items-center gap-3 border-b border-line py-3 last:border-0">
      <span className={device.connected ? "status-dot-done" : "status-dot-idle"} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg-strong">{device.name}</p>
        <p className="truncate text-xs text-fg-muted">
          {device.connected
            ? "Connected"
            : device.lastSeenAt
              ? `Last seen ${formatTime(device.lastSeenAt)}`
              : `Paired ${formatTime(device.pairedAt)}`}
          {" · "}
          <span className="font-mono">{device.id}</span>
        </p>
      </div>
      {confirming ? (
        <button
          type="button"
          className="btn-danger h-8"
          onMouseLeave={() => setConfirming(false)}
          onClick={() => void revoke()}
        >
          Revoke
        </button>
      ) : (
        <IconButton icon={Trash2} label="Revoke device" onClick={() => setConfirming(true)} />
      )}
    </li>
  );
}

function DeviceList({ serverId }: { serverId: string }) {
  const devices = useStore((s) => s.devicesByServer[serverId]);
  return (
    <SettingsPanel
      title="Paired devices"
      description="Revoking a device disconnects it, and it has to pair again."
    >
      {!devices ? (
        <p className="text-sm text-fg-muted">Loading devices…</p>
      ) : devices.length === 0 ? (
        <p className="text-sm text-fg-muted">No devices are paired with this server.</p>
      ) : (
        <ul aria-live="polite">
          {devices.map((device) => (
            <DeviceRow key={device.id} serverId={serverId} device={device} />
          ))}
        </ul>
      )}
    </SettingsPanel>
  );
}

/** A server's own settings: its name, remote access and the devices it trusts. */
export function ServerSettings({ server }: { server: ServerEntry }) {
  const info = useStore((s) => s.serverInfo[server.id]);
  const setServerInfo = useStore((s) => s.setServerInfo);
  const setDevices = useStore((s) => s.setDevices);
  const [error, setError] = useState("");
  const connected = server.status === "connected";

  useEffect(() => {
    if (!connected) {
      return;
    }
    let cancelled = false;
    Promise.all([api.server.info(server.id), api.devices.list(server.id)])
      .then(([nextInfo, devices]) => {
        if (!cancelled) {
          setServerInfo(server.id, nextInfo);
          setDevices(server.id, devices);
          setError("");
        }
      })
      .catch((failure: Error) => {
        if (!cancelled) {
          setError(failure.message);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [server.id, connected, setServerInfo, setDevices]);

  if (!connected) {
    return (
      <div className="card p-4">
        <p role="status" className="text-sm text-fg-muted">
          {server.name} is {server.status === "connecting" ? "connecting" : "offline"}. Its settings
          are available once it is connected.
        </p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="card p-4">
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      </div>
    );
  }
  if (!info) {
    return (
      <div className="card p-4">
        <p role="status" className="text-sm text-fg-muted">
          Loading server settings…
        </p>
      </div>
    );
  }
  return (
    <>
      <NameForm key={info.name} serverId={server.id} info={info} />
      <RemoteAccessForm key={JSON.stringify(info.remoteAccess)} serverId={server.id} info={info} />
      <InviteForm server={server} info={info} />
      <DeviceList serverId={server.id} />
    </>
  );
}
