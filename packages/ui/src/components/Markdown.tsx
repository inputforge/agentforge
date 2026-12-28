import { memo, type ComponentProps, type ReactNode } from "react";
import { parseThreadLink } from "@agentforge/common/threadLink";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * The app's markdown renderer. `chat` is for agent messages and plans; `document` is for
 * reading a project document, with headings that anchor and more room between sections.
 * Both read at `text-base` (DESIGN.md: Type).
 */

type Components = NonNullable<ComponentProps<typeof ReactMarkdown>["components"]>;

const mdRemarkPlugins = [remarkGfm];

function CodeBlock({ lang, children }: { lang?: string; children: ReactNode }) {
  return (
    <div className="my-3 overflow-hidden rounded border border-line bg-raised">
      {lang && <div className="border-b border-line px-3 py-1 text-xs text-fg-faint">{lang}</div>}
      <pre className="overflow-x-auto px-3 py-2 font-mono text-xs leading-5 text-fg">
        {children}
      </pre>
    </div>
  );
}

const shared: Components = {
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-accent underline underline-offset-2 hover:text-accent-hover"
    >
      {children}
    </a>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-line-strong pl-4 text-fg-muted">
      {children}
    </blockquote>
  ),
  code: ({ className, children }) => {
    const lang = /language-(\w+)/.exec(className ?? "")?.[1];
    const text = String(children);
    // Fenced blocks carry a language or span lines; anything else is inline code.
    if (lang || text.includes("\n")) {
      return <CodeBlock lang={lang}>{text.replace(/\n$/, "")}</CodeBlock>;
    }
    return (
      <code className="rounded border border-line bg-raised px-1 font-mono text-sm text-fg-strong">
        {children}
      </code>
    );
  },
  em: ({ children }) => <em className="italic">{children}</em>,
  hr: () => <hr className="my-6 border-line" />,
  pre: ({ children }) => <>{children}</>,
  strong: ({ children }) => <strong className="font-semibold text-fg-strong">{children}</strong>,
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded border border-line">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  td: ({ children }) => (
    <td className="border-t border-line px-3 py-2 align-top text-fg">{children}</td>
  ),
  th: ({ children }) => (
    <th className="bg-raised px-3 py-2 text-left align-top font-medium text-fg-strong">
      {children}
    </th>
  ),
};

const chat: Components = {
  ...shared,
  h1: ({ children }) => (
    <h1 className="mt-4 mb-2 text-lg font-semibold text-fg-strong">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-4 mb-2 text-base font-semibold text-fg-strong">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-3 mb-1 text-base font-medium text-fg-strong">{children}</h3>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,
  ol: ({ children, start }) => (
    <ol start={start} className="my-2 list-decimal space-y-1 pl-6 text-base text-fg">
      {children}
    </ol>
  ),
  p: ({ children }) => <p className="my-2 text-base text-fg">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-1 pl-6 text-base text-fg">{children}</ul>
  ),
};

function Heading({
  className,
  level,
  children,
}: {
  className: string;
  level: 1 | 2 | 3 | 4 | 5 | 6;
  children: ReactNode;
}) {
  const Tag = `h${level}` as const;
  return (
    <Tag tabIndex={-1} className={`scroll-mt-4 ${className}`}>
      {children}
    </Tag>
  );
}

const documentComponents: Components = {
  ...shared,
  h1: ({ children }) => (
    <Heading level={1} className="mt-8 mb-4 text-xl font-semibold text-fg-strong">
      {children}
    </Heading>
  ),
  h2: ({ children }) => (
    <Heading
      level={2}
      className="mt-8 mb-3 border-b border-line pb-2 text-lg font-semibold text-fg-strong"
    >
      {children}
    </Heading>
  ),
  h3: ({ children }) => (
    <Heading level={3} className="mt-6 mb-2 text-base font-semibold text-fg-strong">
      {children}
    </Heading>
  ),
  h4: ({ children }) => (
    <Heading level={4} className="mt-4 mb-2 text-base font-medium text-fg-strong">
      {children}
    </Heading>
  ),
  h5: ({ children }) => (
    <Heading level={5} className="mt-4 mb-2 text-sm font-medium text-fg-strong">
      {children}
    </Heading>
  ),
  h6: ({ children }) => (
    <Heading level={6} className="mt-4 mb-2 text-sm font-medium text-fg-muted">
      {children}
    </Heading>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,
  ol: ({ children, start }) => (
    <ol start={start} className="my-3 list-decimal space-y-1 pl-6 text-base text-fg">
      {children}
    </ol>
  ),
  p: ({ children }) => <p className="my-3 text-base text-fg">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-3 list-disc space-y-1 pl-6 text-base text-fg">{children}</ul>
  ),
};

export type MarkdownVariant = "chat" | "document";

const VARIANTS: Record<MarkdownVariant, Components> = { chat, document: documentComponents };

// The server sends a fresh transcript for each chunk. Keep completed messages
// rendered while the current reply streams.
const safeUrl = (url: string) => (parseThreadLink(url) ? url : defaultUrlTransform(url));

export const MarkdownContent = memo(function MarkdownContent({
  text,
  variant = "chat",
}: {
  text: string;
  variant?: MarkdownVariant;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={mdRemarkPlugins}
      components={VARIANTS[variant]}
      urlTransform={safeUrl}
    >
      {text}
    </ReactMarkdown>
  );
});
