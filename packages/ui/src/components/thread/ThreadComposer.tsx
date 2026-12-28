import { clsx } from "clsx";
import { ArrowUp, LoaderCircle, Paperclip, Square, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, KeyboardEvent, ReactNode } from "react";

import { IconButton } from "../layout/IconButton";
import { useStore, type MessageDraft } from "../../store";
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
  draftKey?: string;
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
  draftKey,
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
  const [localDraft, setLocalDraft] = useState<MessageDraft>({
    text: initialText,
    attachments: [],
  });
  const savedDraft = useStore((s) => (draftKey ? s.messageDrafts[draftKey] : undefined));
  const draft = savedDraft ?? localDraft;
  const { text, attachments } = draft;
  const updateDraft = useCallback(
    (change: (draft: MessageDraft) => MessageDraft) => {
      if (!draftKey) {
        setLocalDraft(change);
        return;
      }
      const store = useStore.getState();
      store.setMessageDraft(draftKey, change(store.messageDrafts[draftKey] ?? localDraft));
    },
    [draftKey, localDraft],
  );
  const [choice, setChoice] = useState<{ source: string; values: AgentConfigChoice } | null>(null);
  const [catalog, setCatalog] = useState<{
    source: string;
    error?: string;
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
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      const value = event.target.value;
      updateDraft((previous) => ({ ...previous, text: value }));
    },
    [updateDraft],
  );
  const chooseSetting = useCallback(
    (id: string, value: string) =>
      setChoice((previous) => ({
        source: configSource,
        values: { ...(previous?.source === configSource ? previous.values : {}), [id]: value },
      })),
    [configSource],
  );
  const removeAttachment = useCallback(
    (path: string) => {
      updateDraft((previous) => ({
        ...previous,
        attachments: previous.attachments.filter((file) => file.path !== path),
      }));
    },
    [updateDraft],
  );

  const pickFiles = useCallback(async () => {
    setPickingFiles(true);
    try {
      if (!pickAttachments) {
        return;
      }
      const files = await pickAttachments();
      updateDraft((previous) => ({
        ...previous,
        attachments: [
          ...new Map([...previous.attachments, ...files].map((file) => [file.path, file])).values(),
        ],
      }));
    } catch (error) {
      addNotification({ message: (error as Error).message, type: "error" });
    } finally {
      setPickingFiles(false);
    }
  }, [addNotification, pickAttachments, updateDraft]);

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
        // A provider may be missing. Keep discovery errors local to its own picker.
        setCatalog({ options: null, source, error: (error as Error).message });
      }
    } finally {
      if (configRequest.current === request) {
        setLoadingSource(undefined);
      }
    }
  }, [configSource, loadConfig, loadingConfig]);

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
        // Sending can finish after the user has navigated back and started a new draft.
        updateDraft((previous) => (previous === draft ? { text: "", attachments: [] } : previous));
      } catch (error) {
        addNotification({ message: (error as Error).message, type: "error" });
      } finally {
        busy.current = false;
        setAction(undefined);
      }
    },
    [addNotification, attachments, canSend, chosen, onSend, text, draft, updateDraft],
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

  const iconOnly = buttonLabel === "Send" || showStop;
  const ActionIcon = action ? LoaderCircle : showStop ? Square : ArrowUp;
  return (
    <form
      aria-label={label}
      onSubmit={submit}
      onKeyDown={keyDown}
      className={clsx(
        !floating &&
          "rounded border border-line bg-raised transition-colors focus-within:border-line-strong",
      )}
    >
      <fieldset disabled={!!action} className="min-w-0">
        <textarea
          aria-label={label}
          required={requireText}
          rows={2}
          className={clsx(
            floating ? "min-h-14" : "min-h-17",
            "block max-h-48 w-full resize-none field-sizing-content bg-transparent px-4 pt-4 pb-2 text-base text-fg outline-none placeholder:text-fg-muted",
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
        <div className="flex min-w-0 items-center gap-2 px-2 pb-2">
          <IconButton
            icon={Paperclip}
            label="Attach files"
            onClick={pickFiles}
            disabled={pickingFiles || !pickAttachments}
          />
          <div className="ml-auto flex min-w-0 items-center justify-end gap-2">
            <AgentPicker
              agentType={agentType}
              agents={agents}
              onAgentChange={onAgentChange}
              config={available}
              configError={
                config === undefined && catalog?.source === configSource ? catalog.error : undefined
              }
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
              aria-label={buttonLabel}
              className={clsx(
                "shrink-0",
                iconOnly
                  ? "inline-flex size-8 items-center justify-center rounded bg-fg-strong text-canvas transition-colors hover:bg-fg disabled:bg-fg/10 disabled:text-fg-muted"
                  : "btn-primary",
              )}
            >
              <ActionIcon
                size={16}
                className={action ? "animate-spin" : showStop ? "fill-current" : undefined}
              />
              {!iconOnly && buttonLabel}
            </button>
          </div>
        </div>
      </fieldset>
    </form>
  );
}
