import { clsx } from "clsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";

import { MarkdownContent } from "../Markdown";
import { EmptyState } from "../ui/EmptyState";

const INDENT = ["pl-2", "pl-4", "pl-6", "pl-8", "pl-10", "pl-12"];

interface OutlineEntry {
  heading: HTMLHeadingElement;
  level: number;
  title: string;
}

export function ProjectDocReader({ markdown }: { markdown: string }) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const [entries, setEntries] = useState<OutlineEntry[]>([]);
  const [activeHeading, setActiveHeading] = useState<HTMLHeadingElement>();
  const content = useMemo(
    () =>
      markdown.trim() ? (
        <MarkdownContent text={markdown} variant="document" />
      ) : (
        <EmptyState title="Empty document" hint="Edit it, or ask an agent to write it." />
      ),
    [markdown],
  );

  useEffect(() => {
    const scroller = scrollerRef.current;
    const article = articleRef.current;
    if (!scroller || !article) return;

    const outline = Array.from(
      article.querySelectorAll<HTMLHeadingElement>("h1, h2, h3, h4, h5, h6"),
      (heading) => ({
        heading,
        level: Number(heading.tagName.slice(1)),
        title: heading.textContent.trim(),
      }),
    ).filter((entry) => entry.title);
    setEntries(outline);

    const updateActiveHeading = () => {
      const top = scroller.getBoundingClientRect().top + 24;
      const active = outline.findLast(({ heading }) => heading.getBoundingClientRect().top <= top);
      setActiveHeading(active?.heading);
    };
    updateActiveHeading();
    if (outline.length === 0) return;

    const observer = new ResizeObserver(updateActiveHeading);
    observer.observe(scroller);
    observer.observe(article);
    scroller.addEventListener("scroll", updateActiveHeading, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener("scroll", updateActiveHeading);
    };
  }, []);

  const jumpToHeading = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const { heading } = entries[Number(event.currentTarget.value)];
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: "start" });
    },
    [entries],
  );

  const firstLevel = Math.min(...entries.map(({ level }) => level));

  return (
    <div ref={scrollerRef} className="@container-size min-h-0 flex-1 overflow-auto">
      <div className="mx-auto flex max-w-[1008px] flex-col gap-4 p-4 @min-[56rem]:flex-row @min-[56rem]:items-start">
        {entries.length > 0 && (
          <nav
            aria-label="On this page"
            className="w-full max-w-3xl self-center border-b border-line pb-3 @min-[56rem]:sticky @min-[56rem]:top-4 @min-[56rem]:max-h-[calc(100cqh-2rem)] @min-[56rem]:w-44 @min-[56rem]:shrink-0 @min-[56rem]:self-start @min-[56rem]:overflow-y-auto @min-[56rem]:border-b-0 @min-[56rem]:pb-0"
          >
            <span className="section-label mb-2 block">On this page</span>
            <ul>
              {entries.map(({ heading, level, title }, index) => (
                <li key={index}>
                  <button
                    type="button"
                    value={index}
                    aria-current={heading === activeHeading ? "location" : undefined}
                    className={clsx(
                      "w-full wrap-anywhere rounded py-1 pr-2 text-left text-sm hover:bg-hover hover:text-fg",
                      INDENT[level - firstLevel],
                      heading === activeHeading ? " text-fg-strong" : "text-fg-muted",
                    )}
                    onClick={jumpToHeading}
                  >
                    {title}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <article ref={articleRef} className="mx-auto w-full min-w-0 max-w-3xl wrap-anywhere">
          {content}
        </article>
      </div>
    </div>
  );
}
