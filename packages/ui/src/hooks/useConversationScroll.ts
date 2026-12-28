import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ThreadChatState } from "../types";

/** Follow a stream while the reader is at the end. Expanding earlier tool output
 * and scrolling up should leave the reader there, including during a live turn. */
export function useConversationScroll(chat: ThreadChatState | null, pending: number) {
  const viewport = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const followedTo = useRef(0);
  const measured = useRef({ width: 0, height: 0 });
  const [away, setAway] = useState(false);
  const onScroll = useCallback(() => {
    const node = viewport.current;
    if (!node) return;
    const movedByReader = node.scrollTop !== followedTo.current;
    // A larger viewport clamps the scroll position before the observer catches up. The
    // content can grow again in between, so the distance alone looks like scrolling up.
    const { clientWidth: width, clientHeight: height } = node;
    const grew = width > measured.current.width || height > measured.current.height;
    if (following.current && (!movedByReader || grew)) return;
    measured.current = { width, height };
    const distance = node.scrollHeight - node.clientHeight - node.scrollTop;
    following.current = distance <= 24;
    setAway(distance > 80);
  }, []);
  const jump = useCallback(() => {
    following.current = true;
    setAway(false);
    const node = viewport.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
    followedTo.current = node.scrollTop;
    measured.current = { width: node.clientWidth, height: node.clientHeight };
  }, []);

  const follow = useCallback(() => {
    onScroll();
    if (following.current) jump();
  }, [jump, onScroll]);

  useLayoutEffect(() => {
    if (chat || pending) follow();
  }, [chat, pending, follow]);

  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const observer = new ResizeObserver(follow);
    observer.observe(node);
    if (footer.current) observer.observe(footer.current);
    return () => observer.disconnect();
  }, [follow]);

  return { viewport, footer, onScroll, away, jump };
}
