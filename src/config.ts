import { getInput } from "./runner.ts";
import { DEFAULT_TEMPLATE } from "./template.ts";
import type { Mode } from "./publora.ts";

export interface Config {
  apiKey: string;
  platforms: string[];
  changelog: string;
  mode: Mode;
  scheduledTime?: string;
  template: string;
  maxPosts: number;
  dryRun: boolean;
  githubToken: string;
  apiUrl: string;
}

const MODES: readonly Mode[] = ["draft", "schedule", "publish"];
const PLATFORM_ID = /^[a-z0-9]+-[^\s/?#]+$/;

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

  const changelog = input("changelog") || "CHANGELOG.md";
  if (changelog.startsWith("/") || changelog.split("/").includes("..")) {
    throw new Error("Input `changelog` must be a path relative to the repository root.");
  }

  const mode = (input("mode") || "draft") as Mode;
  if (!MODES.includes(mode)) throw new Error(`Input \`mode\` must be one of: ${MODES.join(", ")}.`);

  let scheduledTime: string | undefined;
  const rawTime = input("scheduled-time");
  if (mode === "schedule") {
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(rawTime) || Number.isNaN(Date.parse(rawTime))) {
      throw new Error("Mode `schedule` needs `scheduled-time` in ISO 8601 with a time zone, e.g. 2027-01-15T09:00:00Z.");
    }
    if (Date.parse(rawTime) <= now.getTime()) throw new Error(`\`scheduled-time\` ${rawTime} is in the past.`);
    scheduledTime = new Date(rawTime).toISOString();
  } else if (rawTime) {
    throw new Error("`scheduled-time` is only used with `mode: schedule`.");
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
    changelog,
    mode,
    scheduledTime,
    template: input("template") || DEFAULT_TEMPLATE,
    maxPosts,
    dryRun: dryRunRaw === "true",
    githubToken,
    apiUrl,
  };
}
