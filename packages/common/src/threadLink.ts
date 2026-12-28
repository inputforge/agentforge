export const LINK_SCHEME = "agentforge";

const THREAD_LINK = /^agentforge:\/\/thread\/([\w-]{1,64})\/?$/;

export function threadLink(threadId: string): string {
  return `${LINK_SCHEME}://thread/${threadId}`;
}

export function parseThreadLink(link: string): string | null {
  return THREAD_LINK.exec(link)?.[1] ?? null;
}
