import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { newEntries, parseChangelog, toPlainText } from "./changelog.ts";
import { readConfig, resolveSchedule, type Config, type Schedule } from "./config.ts";
import { listDir, readFile, type Repo } from "./github.ts";
import { planVariants } from "./posts.ts";
import { createPost, PubloraError } from "./publora.ts";
import * as runner from "./runner.ts";
import { render } from "./template.ts";

export interface Deps {
  fetch: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: Date;
}

interface Draft extends Schedule {
  label: string;
  key: string;
  content: string;
  platforms: string[];
}

interface Outcome {
  label: string;
  mode?: string;
  status: "created" | "duplicate" | "dry-run" | "failed";
  postGroupId?: string | null;
  scheduledTime?: string | null;
  error?: string;
}

interface Context {
  env: NodeJS.ProcessEnv;
  config: Config;
  repo: Repo;
  sha: string;
  before: string | null;
  fetch: typeof fetch;
  now: Date;
}

const ZERO_SHA = /^0+$/;
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

class Stop extends Error {}

export async function run(env: NodeJS.ProcessEnv, deps: Deps): Promise<number> {
  let config: Config;
  try {
    config = readConfig(env, deps.now);
  } catch (err) {
    runner.error((err as Error).message);
    return 1;
  }
  runner.mask(config.apiKey);

  const eventName = env.GITHUB_EVENT_NAME ?? "";
  if (eventName.startsWith("pull_request")) {
    runner.error(`publora-action does not run on ${eventName}: it would post changes that are not merged.`);
    return 1;
  }

  let drafts: Draft[];
  try {
    const ctx: Context = {
      env,
      config,
      repo: { apiUrl: env.GITHUB_API_URL ?? "https://api.github.com", token: config.githubToken, repository: env.GITHUB_REPOSITORY ?? "" },
      sha: env.GITHUB_SHA ?? "",
      before: eventName === "push" ? pushBefore(env) : null,
      fetch: deps.fetch,
      now: deps.now ?? new Date(),
    };
    drafts = config.source === "posts" ? await postDrafts(ctx) : await changelogDrafts(ctx);
  } catch (err) {
    if (err instanceof Stop) {
      runner.notice(err.message);
      return finish([], config, env);
    }
    runner.error((err as Error).message);
    return 1;
  }

  if (!drafts.length) {
    runner.info(`Nothing new in ${config.path}.`);
    return finish([], config, env);
  }

  const outcomes: Outcome[] = [];
  for (const draft of drafts) {
    if (!draft.content) {
      outcomes.push({ label: draft.label, mode: draft.mode, status: "failed", error: "post text is empty" });
      continue;
    }
    if (config.dryRun) {
      runner.printUntrusted(`Dry run: ${draft.label} → ${draft.platforms.join(", ")}`, draft.content);
      outcomes.push({ label: draft.label, mode: draft.mode, status: "dry-run" });
      continue;
    }
    try {
      const result = await createPost(
        { apiUrl: config.apiUrl, apiKey: config.apiKey, idempotencyKey: idempotencyKey(draft.key), ...draft },
        deps.fetch,
        deps.sleep,
      );
      if (result.status === "duplicate") {
        runner.warning(`${draft.label}: already sent to Publora with different content in the last 24 hours. Skipped.`);
        outcomes.push({ label: draft.label, mode: draft.mode, status: "duplicate" });
        continue;
      }
      result.warnings.forEach((message) => runner.warning(`${draft.label}: ${message}`));
      outcomes.push({ label: draft.label, mode: draft.mode, status: "created", postGroupId: result.postGroupId, scheduledTime: result.scheduledTime });
    } catch (err) {
      const message = err instanceof PubloraError ? err.message : String(err);
      runner.error(`${draft.label}: ${message}`);
      outcomes.push({ label: draft.label, mode: draft.mode, status: "failed", error: message });
    }
  }

  return finish(outcomes, config, env);
}

function pushBefore(env: NodeJS.ProcessEnv): string {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? "", "utf8")) as { before?: string };
  const before = event.before ?? "";
  if (!before || ZERO_SHA.test(before)) throw new Stop("No previous commit to compare with (new branch). Nothing to post.");
  if (!COMMIT_SHA.test(before)) throw new Error("The push event has no valid `before` commit SHA.");
  return before;
}

function checkLimit(count: number, what: string, config: Config): void {
  if (count > config.maxPosts) {
    throw new Error(
      `${count} new ${what} exceed max-posts (${config.maxPosts}). Nothing was posted. Raise max-posts if this is intended.`,
    );
  }
}

async function postDrafts(ctx: Context): Promise<Draft[]> {
  const { config, repo, sha } = ctx;
  const folders = async (ref: string) =>
    (await listDir(repo, config.path, ref, ctx.fetch))?.filter((e) => e.type === "dir").map((e) => e.name) ?? null;

  let slugs: string[];
  if (config.post) {
    slugs = [config.post];
  } else if (ctx.before) {
    const current = await folders(sha);
    if (current === null) throw new Stop(`${config.path}/ does not exist at this commit. Nothing to post.`);
    const previous = new Set((await folders(ctx.before)) ?? []);
    slugs = current.filter((name) => !previous.has(name)).sort();
  } else {
    throw new Error("With `source: posts`, run on push or set the `post` input to the folder to send.");
  }
  checkLimit(slugs.length, "posts", config);

  const drafts: Draft[] = [];
  for (const slug of slugs) {
    const dir = `${config.path}/${slug}`;
    const entries = await listDir(repo, dir, sha, ctx.fetch);
    if (entries === null) throw new Error(`${dir}/ not found at ${sha.slice(0, 12)}.`);
    const names = entries.filter((e) => e.type === "file" && e.name.endsWith(".md")).map((e) => e.name).sort();
    const files = await Promise.all(
      names.map(async (name) => ({ name, source: (await readFile(repo, `${dir}/${name}`, sha, ctx.fetch)) ?? "" })),
    );

    const plan = planVariants(files, config.platforms);
    if (plan.unusedFiles.length) runner.warning(`${dir}: no connection in \`platforms\` uses ${plan.unusedFiles.join(", ")}.`);
    if (plan.uncovered.length) runner.notice(`${dir}: no post.md and no network file for ${plan.uncovered.join(", ")}; skipped.`);

    for (const variant of plan.variants) {
      const time = variant.meta["scheduled-time"] ?? "";
      const schedule = variant.meta.mode || time
        ? resolveSchedule(variant.meta.mode ?? (time ? "schedule" : config.mode), time, ctx.now)
        : { mode: config.mode, scheduledTime: config.scheduledTime };
      drafts.push({
        label: `${slug}/${variant.file}`,
        key: `${repo.repository}\0${dir}/${variant.file}`,
        content: variant.text,
        platforms: variant.platforms,
        ...schedule,
      });
    }
  }
  return drafts;
}

async function changelogDrafts(ctx: Context): Promise<Draft[]> {
  const { config, repo, sha, env } = ctx;
  const current = await readFile(repo, config.path, sha, ctx.fetch);
  if (current === null) throw new Error(`${config.path} not found at ${sha.slice(0, 12)}.`);
  const after = parseChangelog(current);

  let entries = after.slice(0, 1);
  if (ctx.before) {
    const previous = await readFile(repo, config.path, ctx.before, ctx.fetch);
    if (previous === null) throw new Stop(`${config.path} was added in this push; its entries are taken as the baseline. Nothing to post.`);
    entries = newEntries(parseChangelog(previous), after);
  }
  checkLimit(entries.length, "changelog entries", config);

  const [, name = repo.repository] = repo.repository.split("/");
  const url = `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${repo.repository}/blob/${sha}/${config.path}`;
  return entries.map((entry) => ({
    label: entry.version,
    key: `${repo.repository}\0${config.path}\0${entry.key}`,
    content: render(config.template, {
      name,
      repository: repo.repository,
      version: entry.version,
      title: entry.heading,
      date: entry.date,
      body: toPlainText(entry.body),
      url,
    }),
    platforms: config.platforms,
    mode: config.mode,
    scheduledTime: config.scheduledTime,
  }));
}

export function idempotencyKey(key: string): string {
  return `publora-action-${createHash("sha256").update(key).digest("hex")}`;
}

function finish(outcomes: Outcome[], config: Config, env: NodeJS.ProcessEnv): number {
  const posts = outcomes
    .filter((o) => o.status === "created")
    .map(({ label, postGroupId, scheduledTime }) => ({ name: label, postGroupId, scheduledTime }));
  runner.setOutput("posts", JSON.stringify(posts), env);
  runner.setOutput("count", String(posts.length), env);

  if (outcomes.length) runner.appendSummary(summary(outcomes, config), env);
  return outcomes.some((o) => o.status === "failed") ? 1 : 0;
}

function summary(outcomes: Outcome[], config: Config): string {
  const cell = (value: string) => value.replace(/[|<>]/g, (c) => `\\${c}`).replace(/\n/g, " ");
  const rows = outcomes.map((o) => {
    const detail = o.error ?? o.postGroupId ?? (o.status === "dry-run" ? "not sent" : "");
    return `| ${cell(o.label)} | ${o.status} | ${o.mode ?? ""} | ${cell(detail ?? "")} | ${o.scheduledTime ?? ""} |`;
  });
  return [
    `### Publora${config.dryRun ? ": dry run" : ""}`,
    "",
    "| Post | Status | Mode | Post group / error | Scheduled |",
    "|---|---|---|---|---|",
    ...rows,
  ].join("\n");
}
