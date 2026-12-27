import { SquarePen } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { LOCAL_SERVER_ID } from "@agentforge/common/ipc";
import { AGENT_TYPES } from "@agentforge/common/types";
import { api } from "../../lib/api";
import { useStore } from "../../store";
import type { AgentType, Thread } from "../../types";
import { IconButton } from "../layout/IconButton";
import type { AgentRailOption } from "../thread/AgentPicker";
import { ThreadChat } from "../thread/ThreadChat";
import { ThreadComposer } from "../thread/ThreadComposer";
import type { ComposerDraft } from "../thread/ThreadComposer";

// A custom agent needs a command typed in; the system chat starts from one message.
const AGENTS: readonly AgentRailOption[] = AGENT_TYPES.filter((type) => type !== "custom").map(
  (value) => ({ value }),
);

/**
 * The system chat, which works across every project: the whole of an empty Home, or the column
 * beside its queue once a conversation exists.
 */
export function SystemChat({ layout }: { layout: "page" | "side" }) {
  const systemThread = useStore((s) => s.systemThread);

  useEffect(() => {
    if (systemThread?.unread) {
      void api.threads.markRead(systemThread.id).catch(() => {
        /* the dot simply stays until the next view */
      });
    }
  }, [systemThread?.id, systemThread?.unread]);

  if (systemThread) {
    return (
      <ThreadChat key={systemThread.id} threadId={systemThread.id} floating={layout === "page"} />
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto my-auto w-full max-w-180 px-4 py-8">
        <h1 className="mb-6 text-center text-lg font-semibold text-fg-strong">
          What should we work on?
        </h1>
        <SystemChatStart />
      </div>
    </div>
  );
}

/** The first message, which starts the system chat with the chosen agent. */
export function SystemChatStart() {
  const [agentType, setAgentType] = useState<AgentType>("claude-code");

  const send = useCallback(
    async ({ text, attachments, config }: ComposerDraft) => {
      const thread = await api.system.start({ agentType, attachments, config, prompt: text });
      useStore.getState().setSystemThread(thread);
    },
    [agentType],
  );
  const pickAttachments = useCallback(() => api.attachments.pick(LOCAL_SERVER_ID), []);

  return (
    <div className="glass transition-colors focus-within:border-accent">
      <ThreadComposer
        floating
        label="Message the system chat"
        placeholder="Ask about your projects, or start work in any of them…"
        agentType={agentType}
        agents={AGENTS}
        onAgentChange={setAgentType}
        configSource={`system:${agentType}`}
        pickAttachments={pickAttachments}
        onSend={send}
      />
    </div>
  );
}

/** Home's pane action while a system chat exists: clear it and start over. */
export function SystemChatActions({ thread }: { thread: Thread }) {
  const [confirmClear, setConfirmClear] = useState(false);

  const clear = useCallback(() => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    api.threads.delete(thread.id).catch((error: Error) =>
      useStore.getState().addNotification({
        message: `Could not clear the system chat: ${error.message}`,
        type: "error",
      }),
    );
  }, [confirmClear, thread.id]);
  const cancelClear = useCallback(() => setConfirmClear(false), []);

  return confirmClear ? (
    <>
      <button type="button" className="btn-ghost" onClick={cancelClear}>
        Keep
      </button>
      <button type="button" className="btn-danger" onClick={clear}>
        Clear conversation
      </button>
    </>
  ) : (
    <IconButton icon={SquarePen} label="New conversation" onClick={clear} />
  );
}
