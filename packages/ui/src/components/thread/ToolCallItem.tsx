import { ChevronRight, LoaderCircle, TriangleAlert } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { ToolCallIcon } from "../../lib/ToolCallIcon";
import { toolCallLabel, toolCallState } from "../../lib/toolCalls";
import type { ToolCallState } from "../../lib/toolCalls";
import type { AcpToolCall } from "../../types";
import { diffStats, ToolCallDiffs } from "./ToolCallDiffs";

function StateIcon({ call, state }: { call: AcpToolCall; state: ToolCallState }) {
  if (state === "running") {
    return <LoaderCircle size={16} className="shrink-0 animate-spin text-running" />;
  }
  if (state === "failed") {
    return <TriangleAlert size={16} className="shrink-0 text-danger" />;
  }
  return <ToolCallIcon call={call} size={16} className="shrink-0 text-fg-faint" />;
}

function Detail({ label, text, failed }: { label: string; text: string; failed?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-fg-faint">{label}</span>
      <pre
        className={`max-h-60 overflow-auto whitespace-pre-wrap break-all rounded border border-line bg-raised px-2 py-1 font-mono text-xs ${
          failed ? "text-danger" : "text-fg-muted"
        }`}
      >
        {text}
      </pre>
    </div>
  );
}

/** One tool call: a row naming what it did and on what, expanding to its input and output. */
export function ToolCallItem({ call }: { call: AcpToolCall }) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const state = toolCallState(call);
  const { action, server } = toolCallLabel(call.title);
  // Shell titles are the command itself, which is also the input.
  const input = call.inputSummary && call.inputSummary !== call.title ? call.inputSummary : null;
  const shell = call.kind === "execute";
  // A diff says everything an edit's input would, and a command is already the title.
  const detail = call.diffs?.length || shell ? null : (call.inputDetail ?? input);
  const stats = useMemo(() => (call.diffs?.length ? diffStats(call.diffs) : null), [call.diffs]);
  const expandable = !!(detail || call.resultSummary || call.diffs?.length || shell);

  return (
    <div className="animate-fade-in">
      <button
        type="button"
        onClick={toggle}
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        className="group flex h-7 w-full items-center gap-2 rounded px-2 text-left text-sm not-disabled:hover:bg-hover"
      >
        <StateIcon call={call} state={state} />
        <span
          className={`shrink-0 truncate ${state === "failed" ? "text-danger" : "text-fg-muted group-hover:text-fg"} ${
            input ? "max-w-1/2" : "flex-1"
          }`}
        >
          {action}
        </span>
        {input && (
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-faint">{input}</span>
        )}
        {stats && (
          <span className="shrink-0 text-xs">
            <span className="text-success">+{stats.added}</span>{" "}
            <span className="text-danger">−{stats.removed}</span>
          </span>
        )}
        {server && <span className="shrink-0 text-xs text-fg-faint">{server}</span>}
        {expandable && (
          <ChevronRight
            size={16}
            className={`shrink-0 text-fg-faint ${open ? "rotate-90" : "invisible group-hover:visible"}`}
          />
        )}
      </button>
      {state === "failed" && !open && call.resultSummary && (
        <p className="truncate pl-6 pr-2 text-xs text-danger">{call.resultSummary}</p>
      )}
      {open && (
        <div className="ml-4 flex flex-col gap-2 border-l border-line py-2 pl-3 pr-2">
          {shell && <Detail label="Command" text={call.title} />}
          {call.diffs?.length ? <ToolCallDiffs diffs={call.diffs} /> : null}
          {detail && <Detail label="Input" text={detail} />}
          {call.resultSummary && (
            <Detail
              label={state === "failed" ? "Error" : "Output"}
              text={call.resultSummary}
              failed={state === "failed"}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** A run of calls to the same tool, folded into one row: "Create task ×17". */
export function ToolCallGroup({ calls }: { calls: AcpToolCall[] }) {
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const { action, server } = toolCallLabel(calls[0].title);
  const states = calls.map(toolCallState);
  const state: ToolCallState = states.includes("running")
    ? "running"
    : states.includes("failed")
      ? "failed"
      : "done";
  const failed = states.filter((s) => s === "failed").length;

  return (
    <div className="animate-fade-in">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="group flex h-7 w-full items-center gap-2 rounded px-2 text-left text-sm hover:bg-hover"
      >
        <StateIcon call={calls[0]} state={state} />
        <span className="truncate text-fg-muted group-hover:text-fg">{action}</span>
        <span className="shrink-0 text-fg-faint">×{calls.length}</span>
        {failed > 0 && <span className="shrink-0 text-xs text-danger">{failed} failed</span>}
        <span className="flex-1" />
        {server && <span className="shrink-0 text-xs text-fg-faint">{server}</span>}
        <ChevronRight
          size={16}
          className={`shrink-0 text-fg-faint ${open ? "rotate-90" : "invisible group-hover:visible"}`}
        />
      </button>
      {open && (
        <div className="ml-4 border-l border-line">
          {calls.map((call) => (
            <ToolCallItem key={call.id} call={call} />
          ))}
        </div>
      )}
    </div>
  );
}
