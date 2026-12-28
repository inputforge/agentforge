import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { useStore } from "../../store";

/** Copy the source text, including Markdown that was formatted for display. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const notify = useStore((s) => s.addNotification);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch (error) {
      notify({ type: "error", message: `Copy failed. ${(error as Error).message}` });
    }
  }, [text, notify]);
  return (
    <button
      type="button"
      title={copied ? "Copied" : label}
      aria-label={copied ? "Copied" : label}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded text-fg-faint hover:bg-hover hover:text-fg"
      onClick={copy}
    >
      {copied ? <Check size={12} className="text-success" /> : <Copy size={12} />}
    </button>
  );
}
