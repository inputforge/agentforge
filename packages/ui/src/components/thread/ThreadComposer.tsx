import { clsx } from "clsx";
import { ArrowUp, LoaderCircle, Paperclip, Square, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, KeyboardEvent, ReactNode } from "react";

import { IconButton } from "../layout/IconButton";
import { useStore } from "../../store";
import type {
  AgentConfigChoice,
  AgentConfigOption,
  AgentType,
  PromptAttachment,
} from "../../types";
import { AgentPicker } from "./AgentPicker";
import type { AgentRailOption } from "./AgentPicker";

export interface ComposerDraft {
  text: string;
  attachments: PromptAttachment[];
  /** Settings the user changed in the picker; the rest stay as the agent has them. */
  config?: AgentConfigChoice;
}

interface ThreadComposerProps {
  requireText?: boolean;
  sendLabel?: string;
  label: string;
  placeholder: string;
  initialText?: string;
  autoFocus?: boolean;
  allowEmpty?: boolean;
  disabled?: boolean;
  children?: ReactNode;
  agentType: AgentType;
  /** Agents to choose from, while the agent is not yet fixed. */
  agents?: readonly AgentRailOption[];
  onAgentChange?: (agent: AgentType) => void;
  /** Identifies whose settings these are; a change discards choices made for another. */
  configSource: string;
  /** A live session's settings; undefined to load them on demand with `loadConfig`. */
  config?: AgentConfigOption[] | null;
  preferredConfig?: AgentConfigChoice;
  loadConfig?: () => Promise<AgentConfigOption[] | null>;
  onSend: (draft: ComposerDraft) => Promise<void>;
  /** Picks files on the server the prompt goes to; absent while there is none yet. */
  pickAttachments?: () => Promise<PromptAttachment[]>;
  onEscape?: () => void;
  onStop?: () => Promise<void>;
  /** With `onStop`: a message joins the running turn instead of waiting for it to end. */
  steers?: boolean;
  /** Drawn by a surrounding floating bar: no frame of its own, and a shorter field. */
  floating?: boolean;
}

function AttachmentChip({
  file,
  onRemove,
}: {
  file: PromptAttachment;
  onRemove: (path: string) => void;
}) {
  const remove = useCallback(() => onRemove(file.path), [file.path, onRemove]);
  return (
    <li className="inline-flex h-6 max-w-full items-center gap-2 rounded bg-hover px-2 text-xs text-fg">
      <Paperclip size={16} className="shrink-0 text-fg-muted" />
      <span className="truncate" title={file.path}>
        {file.name}
      </span>
      <button
        type="button"
        onClick={remove}
        aria-label={`Remove ${file.name}`}
        className="shrink-0 text-fg-faint hover:text-danger"
      >
        <X size={16} />
      </button>
    </li>
  );
}

export function ThreadComposer({
  label,
  placeholder,
  initialText = "",
  autoFocus,
  allowEmpty,
  disabled,
  children,
  agentType,
  agents,
  onAgentChange,
  configSource,
  config,
  preferredConfig,
  loadConfig,
  onSend,
  pickAttachments,
  onEscape,
  onStop,
  requireText,
  sendLabel,
  steers,
  floating,
}: ThreadComposerProps) {
  const addNotification = useStore((s) => s.addNotification);
  const [text, setText] = useState(initialText);
  const [attachments, setAttachments] = useState<PromptAttachment[]>([]);
  const [choice, setChoice] = useState<{ source: string; values: AgentConfigChoice } | null>(null);
  const [catalog, setCatalog] = useState<{
    source: string;
    options: AgentConfigOption[] | null;
  }>();
  const [loadingSource, setLoadingSource] = useState<string>();
  const [pickingFiles, setPickingFiles] = useState(false);
  const [action, setAction] = useState<"send" | "stop">();
  const busy = useRef(false);
  const configRequest = useRef(0);

  const available =
    config !== undefined ? config : catalog?.source === configSource ? catalog.options : undefined;
  const chosen = choice?.source === configSource ? choice.values : undefined;
  const loadingConfig = loadingSource === configSource;
  const values = useMemo(() => {
    const effective: AgentConfigChoice = {};
    for (const option of available ?? []) {
      const wanted = chosen?.[option.id] ?? preferredConfig?.[option.id];
      effective[option.id] = option.choices.some(({ id }) => id === wanted)
        ? (wanted as string)
        : option.current;
    }
    return effective;
  }, [available, chosen, preferredConfig]);
  const hasDraft = text.trim().length > 0 || attachments.length > 0;
  const hasSendableDraft = requireText ? text.trim().length > 0 : hasDraft || allowEmpty;
  const canSend = !disabled && !action && !pickingFiles && hasSendableDraft;
  const showStop = !!onStop && !hasDraft;
  const buttonLabel = showStop
    ? "Stop"
    : onStop
      ? steers
        ? "Steer"
        : "Queue"
      : allowEmpty && !hasDraft
        ? "Start thread"
        : (sendLabel ?? "Send");

  const updateText = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => setText(event.target.value),
    [],
  );
  const chooseSetting = useCallback(
    (id: string, value: string) =>
      setChoice((previous) => ({
        source: configSource,
        values: { ...(previous?.source === configSource ? previous.values : {}), [id]: value },
      })),
    [configSource],
  );
  const removeAttachment = useCallback((path: string) => {
    setAttachments((files) => files.filter((file) => file.path !== path));
  }, []);

  const pickFiles = useCallback(async () => {
    setPickingFiles(true);
    try {
      if (!pickAttachments) {
        return;
      }
      const files = await pickAttachments();
      setAttachments((previous) => [
        ...new Map([...previous, ...files].map((file) => [file.path, file])).values(),
      ]);
    } catch (error) {
      addNotification({ message: (error as Error).message, type: "error" });
    } finally {
      setPickingFiles(false);
    }
  }, [addNotification, pickAttachments]);

  const fetchConfig = useCallback(async () => {
    if (!loadConfig || loadingConfig) {
      return;
    }
    const request = ++configRequest.current;
    const source = configSource;
    setLoadingSource(source);
    try {
      const options = await loadConfig();
      if (configRequest.current === request) {
        setCatalog({ options, source });
      }
    } catch (error) {
      if (configRequest.current === request) {
        // Cached as "none" so an open picker does not retry a failing agent in a loop.
        setCatalog({ options: null, source });
        addNotification({ message: (error as Error).message, type: "error" });
      }
    } finally {
      if (configRequest.current === request) {
        setLoadingSource(undefined);
      }
    }
  }, [addNotification, configSource, loadConfig, loadingConfig]);

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!canSend || busy.current) {
        return;
      }
      busy.current = true;
      setAction("send");
      try {
        await onSend({ attachments, config: chosen, text: text.trim() });
        setText("");
        setAttachments([]);
      } catch (error) {
        addNotification({ message: (error as Error).message, type: "error" });
      } finally {
        busy.current = false;
        setAction(undefined);
      }
    },
    [addNotification, attachments, canSend, chosen, onSend, text],
  );

  const stop = useCallback(async () => {
    if (!onStop || busy.current) {
      return;
    }
    busy.current = true;
    setAction("stop");
    try {
      await onStop();
    } catch (error) {
      addNotification({ message: (error as Error).message, type: "error" });
    } finally {
      busy.current = false;
      setAction(undefined);
    }
  }, [addNotification, onStop]);

  const keyDown = useCallback(
    (event: KeyboardEvent<HTMLFormElement>) => {
      if (event.defaultPrevented || event.nativeEvent.isComposing) {
        return;
      }
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && canSend) {
        event.preventDefault();
        event.currentTarget.requestSubmit();
      }
      if (event.key === "Escape" && !action) {
        if (onEscape) {
          onEscape();
        } else if (onStop) {
          void stop();
        }
      }
    },
    [action, canSend, onEscape, onStop, stop],
  );

  const ActionIcon = action ? LoaderCircle : showStop ? Square : ArrowUp;
  return (
    <form
      aria-label={label}
      onSubmit={submit}
      onKeyDown={keyDown}
      className={clsx(
        !floating &&
          "rounded border border-line-strong bg-raised transition-colors focus-within:border-accent",
      )}
    >
      <fieldset disabled={!!action} className="min-w-0">
        <textarea
          aria-label={label}
          required={requireText}
          className={clsx(
            floating ? "min-h-12" : "min-h-24",
            "block max-h-64 w-full resize-y bg-transparent px-3 pt-3 pb-2 text-base text-fg outline-none placeholder:text-fg-faint",
          )}
          placeholder={placeholder}
          value={text}
          onChange={updateText}
          autoFocus={autoFocus}
        />
        {children}
        {attachments.length > 0 && (
          <ul aria-label="Attachments" className="flex flex-wrap gap-2 px-3 pb-3">
            {attachments.map((file) => (
              <AttachmentChip key={file.path} file={file} onRemove={removeAttachment} />
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2 px-2 pb-2">
          <IconButton
            icon={Paperclip}
            label="Attach files"
            onClick={pickFiles}
            disabled={pickingFiles || !pickAttachments}
          />
          <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
            <AgentPicker
              agentType={agentType}
              agents={agents}
              onAgentChange={onAgentChange}
              config={available}
              values={values}
              loading={loadingConfig}
              onLoad={loadConfig ? fetchConfig : undefined}
              onPick={chooseSetting}
            />
            <button
              type={showStop ? "button" : "submit"}
              disabled={showStop ? !!action : !canSend}
              onClick={showStop ? stop : undefined}
              aria-keyshortcuts={showStop ? "Escape" : "Meta+Enter Control+Enter"}
              title={
                showStop
                  ? "Stop the turn and clear its queue (Esc)"
                  : onStop
                    ? steers
                      ? "Send into the running turn (⌘ or Ctrl + Enter). Stop with Esc."
                      : "Queue behind the running turn (⌘ or Ctrl + Enter). Stop with Esc."
                    : "Send (⌘ or Ctrl + Enter)"
              }
              className={clsx("shrink-0", showStop ? "btn-danger" : "btn-primary")}
            >
              <ActionIcon size={16} className={action ? "animate-spin" : undefined} />
              {buttonLabel}
            </button>
          </div>
        </div>
      </fieldset>
    </form>
  );
}
