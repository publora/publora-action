export const DEFAULT_FILE = "post.md";

const FRONTMATTER_KEYS = new Set(["mode", "scheduled-time"]);
const NETWORK_ALIASES: Record<string, string> = { x: "twitter" };

export interface PostFile {
  name: string;
  source: string;
}

export interface Variant {
  file: string;
  text: string;
  meta: Record<string, string>;
  platforms: string[];
}

export interface Plan {
  variants: Variant[];
  unusedFiles: string[];
  uncovered: string[];
}

export function parseFrontmatter(source: string): { meta: Record<string, string>; text: string } {
  const normalized = source.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match) return { meta: {}, text: normalized.trim() };

  const meta: Record<string, string> = {};
  for (const line of (match[1] ?? "").split("\n")) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const pair = line.match(/^([\w-]+):\s*(.*?)\s*$/);
    if (!pair) throw new Error(`Cannot read front matter line: ${line}`);
    const [, key = "", rawValue = ""] = pair;
    if (!FRONTMATTER_KEYS.has(key)) {
      throw new Error(`Unknown front matter key \`${key}\`. Allowed: ${[...FRONTMATTER_KEYS].join(", ")}.`);
    }
    meta[key] = rawValue.replace(/^(["'])(.*)\1$/, "$2");
  }
  return { meta, text: normalized.slice(match[0].length).trim() };
}

function networkOf(file: string): string {
  const name = file.replace(/\.md$/, "");
  return NETWORK_ALIASES[name] ?? name;
}

// Each connection gets the file named after its network (linkedin.md for linkedin-*),
// or post.md when there is none.
export function planVariants(files: PostFile[], platforms: string[]): Plan {
  const byFile = new Map<string, string[]>();
  const uncovered: string[] = [];
  const networkFiles = new Map(files.filter((f) => f.name !== DEFAULT_FILE).map((f) => [networkOf(f.name), f.name]));
  const hasDefault = files.some((f) => f.name === DEFAULT_FILE);

  for (const id of platforms) {
    const file = networkFiles.get(id.split("-")[0] ?? "") ?? (hasDefault ? DEFAULT_FILE : undefined);
    if (!file) {
      uncovered.push(id);
      continue;
    }
    byFile.set(file, [...(byFile.get(file) ?? []), id]);
  }

  const variants = files
    .filter((f) => byFile.has(f.name))
    .map((f) => ({ file: f.name, ...parseFrontmatter(f.source), platforms: byFile.get(f.name) ?? [] }));
  const unusedFiles = files.filter((f) => !byFile.has(f.name)).map((f) => f.name);
  return { variants, unusedFiles, uncovered };
}
