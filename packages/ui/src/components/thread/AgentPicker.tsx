import { clsx } from "clsx";
import { Check, LoaderCircle, Search, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";

import { AGENTS } from "../../lib/agents";
import type { AgentConfigChoice, AgentConfigOption, AgentType } from "../../types";
import { Popover } from "../ui/Popover";
import { Select } from "../ui/Select";
import type { SelectOption } from "../ui/Select";

export interface AgentRailOption {
  value: AgentType;
  disabled?: boolean;
  /** Why it is disabled. */
  hint?: string;
}

type Choice = AgentConfigOption["choices"][number];

/** How many models get a ⌘-digit shortcut. */
const SHORTCUTS = 9;

const ON_OFF = new Set(["on", "off"]);
const isSwitch = (option: AgentConfigOption) =>
  option.choices.length === 2 && option.choices.every(({ id }) => ON_OFF.has(id));

const byCategory = (config: AgentConfigOption[] | null | undefined, category: string) =>
  (config ?? []).filter((option) => option.category === category);

function RailButton({
  option,
  active,
  onPick,
}: {
  option: AgentRailOption;
  active: boolean;
  onPick: (value: AgentType) => void;
}) {
  const { icon: Icon, name } = AGENTS[option.value];
  const handleClick = useCallback(() => onPick(option.value), [onPick, option.value]);
  const label = option.hint ? `${name}: ${option.hint}` : name;
  return (
    <button
      type="button"
      className={clsx(
        "flex h-8 w-full items-center gap-2 rounded px-3 text-left text-sm transition-colors disabled:opacity-40",
        active ? "bg-selected text-accent" : "text-fg-faint hover:bg-hover hover:text-fg",
      )}
      aria-pressed={active}
      aria-label={label}
      title={label}
      disabled={option.disabled}
      onClick={handleClick}
    >
      <Icon size={16} className="shrink-0" />
      <span>{name}</span>
    </button>
  );
}

function ChoiceRow({
  id,
  choice,
  selected,
  active,
  shortcut,
  onPick,
  onHover,
  index,
}: {
  id?: string;
  choice: Choice;
  selected: boolean;
  active?: boolean;
  shortcut?: number;
  onPick: (value: string) => void;
  onHover?: (index: number) => void;
  index?: number;
}) {
  const handleClick = useCallback(() => onPick(choice.id), [onPick, choice.id]);
  const handleMove = useCallback(() => {
    if (onHover && index !== undefined) {
      onHover(index);
    }
  }, [onHover, index]);
  return (
    <li
      id={id}
      role="option"
      aria-selected={selected}
      title={choice.description}
      className={clsx(
        "flex h-8 cursor-default items-center gap-2 rounded px-3 text-sm whitespace-nowrap",
        active ? "bg-hover text-fg-strong" : "text-fg",
        !onHover && "hover:bg-hover",
      )}
      onClick={handleClick}
      onPointerMove={handleMove}
    >
      <span className="flex-1 truncate">{choice.name}</span>
      {selected && <Check size={16} className="flex-shrink-0 text-accent" />}
      {shortcut !== undefined && (
        <kbd className="flex-shrink-0 text-xs text-fg-faint">⌘{shortcut}</kbd>
      )}
    </li>
  );
}

/** The model list: search, arrows and Enter, or ⌘1–9 for the first nine. */
function ModelColumn({
  option,
  value,
  onPick,
}: {
  option: AgentConfigOption;
  value: string;
  onPick: (id: string, value: string) => void;
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? option.choices.filter(
          (choice) =>
            choice.name.toLowerCase().includes(needle) || choice.id.toLowerCase().includes(needle),
        )
      : option.choices;
  }, [option.choices, query]);

  const pick = useCallback((next: string) => onPick(option.id, next), [onPick, option.id]);
  const handleQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setQuery(event.target.value);
    setActive(0);
  }, []);
  const handleKey = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((i) => Math.min(Math.max(i + step, 0), matches.length - 1));
      } else if (event.key === "Enter" && matches[active]) {
        event.preventDefault();
        pick(matches[active].id);
      } else if ((event.metaKey || event.ctrlKey) && /^[1-9]$/.test(event.key)) {
        const match = matches[Number(event.key) - 1];
        if (match) {
          event.preventDefault();
          pick(match.id);
        }
      }
    },
    [active, matches, pick],
  );

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <label className="flex h-10 flex-shrink-0 items-center gap-2 border-b border-line px-3">
        <Search size={16} className="flex-shrink-0 text-fg-faint" />
        <input
          autoFocus
          className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-faint"
          placeholder="Search models…"
          aria-label="Search models"
          aria-controls={listId}
          aria-activedescendant={matches[active] ? `${listId}-${active}` : undefined}
          value={query}
          onChange={handleQuery}
          onKeyDown={handleKey}
        />
      </label>
      <ul
        id={listId}
        role="listbox"
        aria-label={option.name}
        className="min-h-0 flex-1 overflow-y-auto py-1"
      >
        {matches.map((choice, index) => (
          <ChoiceRow
            key={choice.id}
            id={`${listId}-${index}`}
            index={index}
            choice={choice}
            selected={choice.id === value}
            active={index === active}
            shortcut={index < SHORTCUTS ? index + 1 : undefined}
            onPick={pick}
            onHover={setActive}
          />
        ))}
        {matches.length === 0 && (
          <li className="px-3 py-2 text-sm text-fg-faint">No model matches.</li>
        )}
      </ul>
    </div>
  );
}

function ListColumn({
  option,
  value,
  onPick,
}: {
  option: AgentConfigOption;
  value: string;
  onPick: (id: string, value: string) => void;
}) {
  const pick = useCallback((next: string) => onPick(option.id, next), [onPick, option.id]);
  return (
    <div className="flex w-48 flex-shrink-0 flex-col border-l border-line">
      <div
        className="flex h-10 flex-shrink-0 items-center border-b border-line px-3 text-xs text-fg-faint"
        title={option.description}
      >
        {option.name}
      </div>
      <ul role="listbox" aria-label={option.name} className="min-h-0 flex-1 overflow-y-auto py-1">
        {option.choices.map((choice) => (
          <ChoiceRow key={choice.id} choice={choice} selected={choice.id === value} onPick={pick} />
        ))}
      </ul>
    </div>
  );
}

/** An on/off model setting (fast mode) as one toggle; anything else as a segmented control. */
function ConfigToggle({
  option,
  value,
  onPick,
}: {
  option: AgentConfigOption;
  value: string;
  onPick: (id: string, value: string) => void;
}) {
  const on = value === "on";
  const toggle = useCallback(() => onPick(option.id, on ? "off" : "on"), [onPick, option.id, on]);
  if (isSwitch(option)) {
    return (
      <button
        type="button"
        aria-pressed={on}
        title={option.description}
        className={clsx(
          "flex h-6 items-center rounded border px-2 text-xs transition-colors",
          on
            ? "border-accent bg-accent-soft text-accent"
            : "border-line text-fg-muted hover:text-fg",
        )}
        onClick={toggle}
      >
        {option.name}
      </button>
    );
  }
  return (
    <div role="group" aria-label={option.name} title={option.description} className="flex">
      {option.choices.map((choice) => (
        <SegmentButton
          key={choice.id}
          optionId={option.id}
          choice={choice}
          selected={choice.id === value}
          onPick={onPick}
        />
      ))}
    </div>
  );
}

function SegmentButton({
  optionId,
  choice,
  selected,
  onPick,
}: {
  optionId: string;
  choice: Choice;
  selected: boolean;
  onPick: (id: string, value: string) => void;
}) {
  const handleClick = useCallback(() => onPick(optionId, choice.id), [onPick, optionId, choice.id]);
  return (
    <button
      type="button"
      aria-pressed={selected}
      title={choice.description}
      className={clsx(
        "-ml-px flex h-6 items-center border px-2 text-xs first:ml-0 first:rounded-l last:rounded-r transition-colors",
        selected
          ? "relative border-accent bg-accent-soft text-accent"
          : "border-line text-fg-muted hover:text-fg",
      )}
      onClick={handleClick}
    >
      {choice.name}
    </button>
  );
}

function ModeSelect({
  option,
  value,
  onPick,
}: {
  option: AgentConfigOption;
  value: string;
  onPick: (id: string, value: string) => void;
}) {
  const options = useMemo<SelectOption<string>[]>(
    () =>
      option.choices.map((choice) => ({
        label: choice.name,
        title: choice.description,
        value: choice.id,
      })),
    [option.choices],
  );
  const handleChange = useCallback((next: string) => onPick(option.id, next), [onPick, option.id]);
  return (
    <Select
      compact
      icon={ShieldCheck}
      label={option.name}
      title={option.description}
      className="w-auto max-w-48"
      value={value}
      options={options}
      onChange={handleChange}
    />
  );
}

/**
 * The composer's agent settings in one place: which agent (while it can still change), its
 * model, reasoning level, model switches and permission mode. The settings are whatever the
 * agent advertises as ACP session config options, so they follow the agent, not a list here.
 */
export function AgentPicker({
  agentType,
  configError,
  agents,
  onAgentChange,
  config,
  values,
  loading,
  onLoad,
  onPick,
}: {
  agentType: AgentType;
  configError?: string;
  /** Agents to choose from; omitted once the thread's agent is fixed. */
  agents?: readonly AgentRailOption[];
  onAgentChange?: (agent: AgentType) => void;
  /** The agent's settings; undefined until loaded, null when it offers none. */
  config: AgentConfigOption[] | null | undefined;
  /** The value in effect for each setting. */
  values: AgentConfigChoice;
  loading: boolean;
  /** Load the settings; absent while they cannot be loaded (no project, no command). */
  onLoad?: () => void;
  onPick: (id: string, value: string) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((was) => !was), []);
  // The layer is portaled, but React still bubbles its keys to the composer form, where
  // Enter sends and Escape stops the turn. None of that is meant from in here.
  const handleKey = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    }
  }, []);

  // Loads on open, and again when the agent changes under an open picker.
  useEffect(() => {
    if (open && config === undefined && !loading) {
      onLoad?.();
    }
  }, [open, config, loading, onLoad]);

  const [model] = byCategory(config, "model");
  const [reasoning] = byCategory(config, "thought_level");
  const switches = byCategory(config, "model_config");
  const [mode] = byCategory(config, "mode");
  const nameOf = (option: AgentConfigOption | undefined) =>
    option?.choices.find(({ id }) => id === values[option.id])?.name;

  const { icon: Icon, name: agentName } = AGENTS[agentType];
  const summary = [nameOf(model) ?? agentName, nameOf(reasoning)].filter(Boolean).join(" · ");
  const hasFooter = switches.length > 0 || mode !== undefined;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`${agentName}: model, reasoning and permissions`}
        className={clsx(
          "flex h-8 w-auto max-w-64 min-w-0 items-center gap-2 rounded px-2 text-left text-fg-muted hover:bg-hover hover:text-fg",
          open && "bg-hover text-fg",
        )}
        onClick={toggle}
      >
        <Icon size={16} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{summary}</span>
      </button>
      <Popover anchor={trigger} open={open} onClose={close} align="end">
        <div
          role="dialog"
          aria-label="Agent settings"
          className="flex flex-col"
          onKeyDown={handleKey}
        >
          {!agents && (
            <p className="border-b border-line px-3 py-2 text-xs text-fg-muted">
              To switch from {agentName}, start a new thread.
            </p>
          )}
          <div className="flex h-80">
            {agents && onAgentChange && (
              <nav
                aria-label="Agent"
                className="flex w-32 flex-shrink-0 flex-col gap-1 border-r border-line py-1"
              >
                {agents.map((option) => (
                  <RailButton
                    key={option.value}
                    option={option}
                    active={option.value === agentType}
                    onPick={onAgentChange}
                  />
                ))}
              </nav>
            )}
            {model ? (
              <div className="flex w-72 min-w-0">
                <ModelColumn option={model} value={values[model.id] ?? ""} onPick={onPick} />
              </div>
            ) : (
              <p className="flex w-72 items-center justify-center gap-2 px-4 text-center text-sm text-fg-faint">
                {loading ? (
                  <>
                    <LoaderCircle size={16} className="animate-spin" />
                    Starting {agentName} to read its settings…
                  </>
                ) : configError ? (
                  <span className="flex flex-col items-center gap-2 break-words text-fg-muted">
                    {configError}
                    <button type="button" className="btn-secondary" onClick={onLoad}>
                      Try again
                    </button>
                  </span>
                ) : config === undefined ? (
                  onLoad ? (
                    "Settings not loaded."
                  ) : agentType === "custom" ? (
                    "Enter the agent command to see its settings."
                  ) : (
                    "Choose a project to see the agent's settings."
                  )
                ) : (
                  `${agentName} offers no model choice; it uses its own default.`
                )}
              </p>
            )}
            {reasoning && (
              <ListColumn option={reasoning} value={values[reasoning.id] ?? ""} onPick={onPick} />
            )}
          </div>
          {hasFooter && (
            <div className="flex h-10 items-center gap-2 border-t border-line px-2">
              {switches.map((option) => (
                <ConfigToggle
                  key={option.id}
                  option={option}
                  value={values[option.id] ?? ""}
                  onPick={onPick}
                />
              ))}
              {mode && (
                <div className="ml-auto">
                  <ModeSelect option={mode} value={values[mode.id] ?? ""} onPick={onPick} />
                </div>
              )}
            </div>
          )}
        </div>
      </Popover>
    </>
  );
}
