export interface Entry {
  key: string;
  heading: string;
  version: string;
  date: string;
  body: string;
}

const VERSION_PATTERN = /\bv?(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\b/;
const DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
const FENCE = /^\s*(```|~~~)/;

export function parseChangelog(markdown: string): Entry[] {
  const entries: Entry[] = [];
  let current: { heading: string; lines: string[] } | null = null;
  let inFence = false;

  const flush = () => {
    if (current) entries.push(toEntry(current.heading, current.lines));
    current = null;
  };

  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    if (FENCE.test(line)) inFence = !inFence;
    if (!inFence && /^#{1,2}\s/.test(line)) {
      flush();
      if (line.startsWith("## ")) current = { heading: line.slice(3).trim(), lines: [] };
      continue;
    }
    current?.lines.push(line);
  }
  flush();

  return entries.filter((entry) => !/\bunreleased\b/i.test(entry.heading));
}

function toEntry(rawHeading: string, lines: string[]): Entry {
  const heading = stripInline(rawHeading);
  const version = heading.match(VERSION_PATTERN)?.[1] ?? "";
  return {
    key: version || heading.toLowerCase(),
    heading,
    version: version || heading,
    date: heading.match(DATE)?.[1] ?? "",
    body: lines.join("\n").trim(),
  };
}

// Newest-first changelogs yield new entries in posting order: oldest first.
export function newEntries(before: Entry[], after: Entry[]): Entry[] {
  const seen = new Set(before.map((entry) => entry.key));
  return after.filter((entry) => !seen.has(entry.key)).reverse();
}

function stripInline(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])\*(\S(?:.*?\S)?)\*(?=[\s).,!?:;]|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .trim();
}

export function toPlainText(body: string): string {
  const out: string[] = [];
  let inFence = false;

  for (const line of body.split("\n")) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    if (/^\s*\[[^\]]+\]:\s+\S+/.test(line)) continue;

    const heading = line.match(/^#{3,6}\s+(.*)$/);
    if (heading) {
      out.push(`${stripInline(heading[1] ?? "")}:`);
      continue;
    }

    if (!line.trim() && out.at(-1)?.endsWith(":")) continue;

    const bullet = line.match(/^(\s*)[-*+]\s+(.*)$/);
    const text = bullet ? `${bullet[1]}• ${stripInline(bullet[2] ?? "")}` : stripInline(line);
    out.push(text.replace(/\s*\((?=[0-9]*[a-f])[0-9a-f]{7,40}\)/g, "").trimEnd());
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
