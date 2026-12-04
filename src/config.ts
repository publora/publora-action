import { getInput } from "./runner.ts";
import { DEFAULT_TEMPLATE } from "./template.ts";
import type { Mode } from "./publora.ts";

export type Source = "posts" | "changelog";

export interface Schedule {
  mode: Mode;
  scheduledTime?: string;
}

export interface Config extends Schedule {
  apiKey: string;
  platforms: string[];
  source: Source;
  path: string;
  post: string;
  template: string;
  maxPosts: number;
  dryRun: boolean;
  githubToken: string;
  apiUrl: string;
}

const MODES: readonly Mode[] = ["draft", "schedule", "publish"];
const SOURCES: readonly Source[] = ["posts", "changelog"];
const DEFAULT_PATH: Record<Source, string> = { posts: "social", changelog: "CHANGELOG.md" };
const PLATFORM_ID = /^[a-z0-9]+-[^\s/?#]+$/;

export function resolveSchedule(rawMode: string, rawTime: string, now: Date): Schedule {
  const mode = (rawMode || "draft") as Mode;
  if (!MODES.includes(mode)) throw new Error(`\`mode\` must be one of: ${MODES.join(", ")}.`);
  if (mode !== "schedule") {
    if (rawTime) throw new Error("`scheduled-time` is only used with `mode: schedule`.");
    return { mode };
  }
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(rawTime) || Number.isNaN(Date.parse(rawTime))) {
    throw new Error("Mode `schedule` needs `scheduled-time` in ISO 8601 with a time zone, e.g. 2027-01-15T09:00:00Z.");
  }
  if (Date.parse(rawTime) <= now.getTime()) throw new Error(`\`scheduled-time\` ${rawTime} is in the past.`);
  return { mode, scheduledTime: new Date(rawTime).toISOString() };
}

export function readConfig(env: NodeJS.ProcessEnv, now = new Date()): Config {
  const input = (name: string) => getInput(name, env);

  const apiKey = input("api-key");
  if (!apiKey) throw new Error("Input `api-key` is required. Store the key as a repository secret.");

  const platforms = [...new Set(input("platforms").split(/[\s,]+/).filter(Boolean))];
  if (!platforms.length) throw new Error("Input `platforms` is required: one or more Publora connection IDs.");
  const invalid = platforms.filter((id) => !PLATFORM_ID.test(id));
  if (invalid.length) {
    throw new Error(`Invalid platform ID: ${invalid.join(", ")}. Expected IDs like linkedin-Tz9W5i6ZYG.`);
  }

  const source = (input("source") || "posts") as Source;
  if (!SOURCES.includes(source)) throw new Error(`Input \`source\` must be one of: ${SOURCES.join(", ")}.`);

  const path = (input("path") || DEFAULT_PATH[source]).replace(/\/+$/, "");
  if (path.startsWith("/") || path.split("/").includes("..")) {
    throw new Error("Input `path` must be relative to the repository root.");
  }

  const post = input("post");
  if (post && (source !== "posts" || !/^[\w.-]+$/.test(post) || post.startsWith("."))) {
    throw new Error("Input `post` takes a folder name inside `path` and works only with `source: posts`.");
  }

  const maxPosts = Number(input("max-posts") || "3");
  if (!Number.isInteger(maxPosts) || maxPosts < 1) throw new Error("Input `max-posts` must be a positive integer.");

  const dryRunRaw = (input("dry-run") || "false").toLowerCase();
  if (dryRunRaw !== "true" && dryRunRaw !== "false") throw new Error("Input `dry-run` must be true or false.");

  const apiUrl = (input("api-url") || "https://api.publora.com").replace(/\/+$/, "");
  if (!apiUrl.startsWith("https://")) throw new Error("Input `api-url` must use https.");

  const githubToken = input("github-token");
  if (!githubToken) throw new Error("Input `github-token` is empty.");

  return {
    apiKey,
    platforms,
    source,
    path,
    post,
    ...resolveSchedule(input("mode"), input("scheduled-time"), now),
    template: input("template") || DEFAULT_TEMPLATE,
    maxPosts,
    dryRun: dryRunRaw === "true",
    githubToken,
    apiUrl,
  };
}
