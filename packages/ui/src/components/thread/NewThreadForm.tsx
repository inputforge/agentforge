import { clsx } from "clsx";
import { FolderGit2, MessageSquarePlus, ClipboardList, Target } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { ChangeEvent } from "react";

import { AGENT_TYPES } from "@agentforge/common/types";
import { useAvailableCoordinatorProjects } from "../../hooks/useAvailableCoordinatorProjects";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { AgentType, ProjectThread, ThreadMode } from "../../types";
import { Select } from "../ui/Select";
import type { SelectOption } from "../ui/Select";
import type { AgentRailOption } from "./AgentPicker";
import { CheckoutPicker } from "./CheckoutPicker";
import { ThreadComposer } from "./ThreadComposer";
import type { ComposerDraft } from "./ThreadComposer";

type ThreadKind = "thread" | "plan" | "initiative";

const KIND = {
  initiative: {
    heading: "What should the coordinator deliver?",
    icon: Target,
    option: { label: "Initiative", title: "A coordinator plans milestones and delegates them" },
    placeholder: "Describe the outcome, constraints, and what done looks like…",
    send: "Start initiative",
  },
  plan: {
    heading: "What should we plan?",
    icon: ClipboardList,
    option: { label: "Plan", title: "Read-only planning with Claude Code" },
    placeholder: "Describe what you’d like to research or plan…",
    send: "Start plan",
  },
  thread: {
    heading: "What are we working on?",
    icon: MessageSquarePlus,
    option: { label: "Thread", title: "A conversation with one agent" },
    placeholder: "Ask a question or give the agent a task…",
    send: "Start thread",
  },
} as const;

const PICKER = "w-auto min-w-0 max-w-48";

const AGENT_RAIL: readonly AgentRailOption[] = AGENT_TYPES.map((value) => ({ value }));

function lastUsedProject(threads: ProjectThread[]): string | undefined {
  let latest: ProjectThread | undefined;
  for (const thread of threads) {
    if (!latest || thread.updatedAt > latest.updatedAt) {
      latest = thread;
    }
  }
  return latest?.projectId;
}

/** Starts a thread, a plan or an initiative. */
export function NewThreadForm({
  projectId: initialProjectId,
  lockProject,
  prompt,
  planMode,
  showHeading,
  autoFocus,
  allowEmpty,
  floating,
  onCreated,
  onEscape,
}: {
  projectId?: string;
  /** The surrounding view is already about `projectId`. */
  lockProject?: boolean;
  prompt?: string;
  planMode?: boolean;
  showHeading?: boolean;
  autoFocus?: boolean;
  /** Let a plain thread start without a first message. */
  allowEmpty?: boolean;
  /** A glass bar floating over the page, the pickers inside it. */
  floating?: boolean;
  onCreated: (thread: ProjectThread) => void;
  onEscape?: () => void;
}) {
  const projects = useStore((s) => s.projects);
  const initiativeProjects = useAvailableCoordinatorProjects();
  const selectedProjectId = useStore((s) => s.selectedProjectId);

  // Where work last happened is the likeliest place for more; the picker shows the guess.
  const [chosenProject, setChosenProject] = useState(
    () =>
      initialProjectId ??
      selectedProjectId ??
      lastUsedProject(useStore.getState().threads) ??
      projects[0]?.id,
  );
  const [chosenKind, setChosenKind] = useState<ThreadKind>(planMode ? "plan" : "thread");
  const [agentType, setAgentType] = useState<AgentType>("claude-code");
  const [customCommand, setCustomCommand] = useState("");
  const [chosenMode, setMode] = useState<ThreadMode>("local");
  const [startPoint, setStartPoint] = useState("");
  const [creating, setCreating] = useState(false);

  const project = projects.find((item) => item.id === chosenProject) ?? projects[0];
  const projectId = project?.id;
  const empty = useStore((s) => projectId && s.hasCommits[projectId] === false);
  const mode = empty ? "local" : chosenMode;

  const kindOptions = useMemo(() => {
    const kinds: ThreadKind[] = ["thread"];
    if (agentType === "claude-code") {
      kinds.push("plan");
    }
    // A project has one coordinator at a time.
    if (initiativeProjects.some((item) => !projectId || item.id === projectId)) {
      kinds.push("initiative");
    }
    return kinds.map((value): SelectOption<ThreadKind> => ({ ...KIND[value].option, value }));
  }, [agentType, initiativeProjects, projectId]);
  const kind = kindOptions.some(({ value }) => value === chosenKind) ? chosenKind : "thread";
  const { heading, icon, placeholder, send } = KIND[kind];

  const projectOptions = useMemo<SelectOption<string>[]>(
    () =>
      (kind === "initiative" ? initiativeProjects : projects).map((item) => ({
        label: item.name,
        title: item.localPath,
        value: item.id,
      })),
    [initiativeProjects, kind, projects],
  );

  const command = agentType === "custom" ? customCommand.trim() : undefined;
  const agentReady = agentType !== "custom" || !!command;
  const canCreate = !!project && agentReady && !creating;

  const create = useCallback(
    async ({ text, attachments, config }: ComposerDraft) => {
      if (!projectId || !canCreate) {
        return;
      }
      setCreating(true);
      try {
        const thread = await api.threads.create({
          agentType,
          attachments,
          baseBranch: mode === "worktree" ? startPoint : undefined,
          config,
          coordinator: kind === "initiative",
          customCommand: command,
          mode,
          planMode: kind === "plan",
          projectId,
          prompt: text,
        });
        // A live status event may already have overtaken the creation reply.
        const store = useStore.getState();
        if (!store.threads.some((item) => item.id === thread.id)) store.upsertThread(thread);
        onCreated(thread);
      } finally {
        setCreating(false);
      }
    },
    [agentType, canCreate, command, kind, mode, onCreated, projectId, startPoint],
  );

  const pickAttachments = useMemo(
    () => (projectId ? () => api.attachments.pickForProject(projectId) : undefined),
    [projectId],
  );
  const loadConfig = useCallback(
    () => (projectId ? api.agents.config(projectId, agentType, command) : Promise.resolve(null)),
    [agentType, command, projectId],
  );

  const chooseProject = useCallback((id: string) => {
    setChosenProject(id);
    setStartPoint("");
  }, []);
  const editCommand = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setCustomCommand(event.target.value);
  }, []);

  return (
    <section aria-label="Start a thread">
      {showHeading && (
        <h1 className="mb-6 text-center text-lg font-semibold text-fg-strong">{heading}</h1>
      )}
      <div className={clsx(floating && "glass transition-colors focus-within:border-line-strong")}>
        <ThreadComposer
          floating={floating}
          label={kind === "initiative" ? "Initiative goal" : "First message"}
          placeholder={placeholder}
          initialText={prompt}
          autoFocus={autoFocus}
          allowEmpty={allowEmpty && kind === "thread"}
          requireText={kind === "initiative"}
          sendLabel={send}
          disabled={!canCreate}
          agentType={agentType}
          agents={AGENT_RAIL}
          onAgentChange={setAgentType}
          configSource={JSON.stringify([projectId, agentType, command])}
          loadConfig={projectId && agentReady ? loadConfig : undefined}
          pickAttachments={pickAttachments}
          onSend={create}
          onEscape={onEscape}
        >
          {agentType === "custom" && (
            <input
              aria-label="Custom ACP agent command"
              className="field mx-3 mb-2 w-[calc(100%-1.5rem)]"
              placeholder="ACP agent command, e.g. gemini --experimental-acp"
              value={customCommand}
              onChange={editCommand}
              required
            />
          )}
        </ThreadComposer>
        <fieldset
          disabled={creating}
          className={clsx(
            "flex min-w-0 flex-wrap items-center gap-2 text-sm text-fg-muted",
            floating ? "border-t border-line p-2" : "mt-2",
          )}
        >
          {!lockProject && (
            <Select
              compact
              icon={FolderGit2}
              label="Project"
              placeholder="Choose a project"
              className={PICKER}
              value={projectId ?? null}
              options={projectOptions}
              onChange={chooseProject}
            />
          )}
          <Select
            compact
            icon={icon}
            label="What to start"
            className={PICKER}
            value={kind}
            options={kindOptions}
            onChange={setChosenKind}
          />
          <CheckoutPicker
            mode={mode}
            onModeChange={setMode}
            projectId={projectId}
            defaultBase={project?.baseBranch}
            startPoint={startPoint}
            onStartPointChange={setStartPoint}
          />
        </fieldset>
      </div>
    </section>
  );
}
