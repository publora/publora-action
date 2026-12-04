import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { newEntries, parseChangelog, toPlainText, type Entry } from "./changelog.ts";
import { readConfig, type Config } from "./config.ts";
import { readRepoFile } from "./github.ts";
import { createPost, PubloraError } from "./publora.ts";
import * as runner from "./runner.ts";
import { render } from "./template.ts";

export interface Deps {
  fetch: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: Date;
}

interface Outcome {
  version: string;
  status: "created" | "duplicate" | "dry-run" | "failed";
  postGroupId?: string | null;
  scheduledTime?: string | null;
  error?: string;
}

const ZERO_SHA = /^0+$/;
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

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

  const repository = env.GITHUB_REPOSITORY ?? "";
  const sha = env.GITHUB_SHA ?? "";
  const read = (ref: string) =>
    readRepoFile(
      { apiUrl: env.GITHUB_API_URL ?? "https://api.github.com", token: config.githubToken, repository, path: config.changelog, ref },
      deps.fetch,
    );

  let entries: Entry[];
  try {
    const current = await read(sha);
    if (current === null) {
      runner.error(`${config.changelog} not found at ${sha.slice(0, 12)}.`);
      return 1;
    }
    const after = parseChangelog(current);

    if (eventName === "push") {
      const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? "", "utf8")) as { before?: string };
      const before = event.before ?? "";
      if (!before || ZERO_SHA.test(before)) {
        runner.notice("No previous commit to compare with (new branch). Nothing to post.");
        return finish([], config, env);
      }
      if (!COMMIT_SHA.test(before)) {
        runner.error("The push event has no valid `before` commit SHA.");
        return 1;
      }
      const previous = await read(before);
      if (previous === null) {
        runner.notice(`${config.changelog} was added in this push; its entries are taken as the baseline. Nothing to post.`);
        return finish([], config, env);
      }
      entries = newEntries(parseChangelog(previous), after);
    } else {
      entries = after.slice(0, 1);
    }
  } catch (err) {
    runner.error((err as Error).message);
    return 1;
  }

  if (!entries.length) {
    runner.info(`No new entries in ${config.changelog}.`);
    return finish([], config, env);
  }
  if (entries.length > config.maxPosts) {
    runner.error(
      `${entries.length} new changelog entries exceed max-posts (${config.maxPosts}). Nothing was posted. ` +
        "Raise max-posts if this is intended.",
    );
    return 1;
  }

  const [, name = repository] = repository.split("/");
  const url = `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${repository}/blob/${sha}/${config.changelog}`;
  const outcomes: Outcome[] = [];

  for (const entry of entries) {
    let content: string;
    try {
      content = render(config.template, {
        name,
        repository,
        version: entry.version,
        title: entry.heading,
        date: entry.date,
        body: toPlainText(entry.body),
        url,
      });
    } catch (err) {
      runner.error((err as Error).message);
      return 1;
    }
    if (!content) {
      outcomes.push({ version: entry.version, status: "failed", error: "rendered post is empty" });
      continue;
    }

    if (config.dryRun) {
      runner.printUntrusted(`Dry run: ${entry.version}`, content);
      outcomes.push({ version: entry.version, status: "dry-run" });
      continue;
    }

    try {
      const result = await createPost(
        {
          apiUrl: config.apiUrl,
          apiKey: config.apiKey,
          idempotencyKey: idempotencyKey(repository, config.changelog, entry.key),
          content,
          platforms: config.platforms,
          mode: config.mode,
          scheduledTime: config.scheduledTime,
        },
        deps.fetch,
        deps.sleep,
      );
      if (result.status === "duplicate") {
        runner.warning(`${entry.version}: already sent to Publora with different content in the last 24 hours. Skipped.`);
        outcomes.push({ version: entry.version, status: "duplicate" });
        continue;
      }
      result.warnings.forEach((message) => runner.warning(`${entry.version}: ${message}`));
      outcomes.push({ version: entry.version, status: "created", postGroupId: result.postGroupId, scheduledTime: result.scheduledTime });
    } catch (err) {
      const message = err instanceof PubloraError ? err.message : String(err);
      runner.error(`${entry.version}: ${message}`);
      outcomes.push({ version: entry.version, status: "failed", error: message });
    }
  }

  return finish(outcomes, config, env);
}

export function idempotencyKey(repository: string, path: string, entryKey: string): string {
  return `publora-action-${createHash("sha256").update(`${repository}\0${path}\0${entryKey}`).digest("hex")}`;
}

function finish(outcomes: Outcome[], config: Config, env: NodeJS.ProcessEnv): number {
  const posts = outcomes
    .filter((o) => o.status === "created")
    .map(({ version, postGroupId, scheduledTime }) => ({ version, postGroupId, scheduledTime }));
  runner.setOutput("posts", JSON.stringify(posts), env);
  runner.setOutput("count", String(posts.length), env);

  if (outcomes.length) runner.appendSummary(summary(outcomes, config), env);
  return outcomes.some((o) => o.status === "failed") ? 1 : 0;
}

function summary(outcomes: Outcome[], config: Config): string {
  const cell = (value: string) => value.replace(/[|<>]/g, (c) => `\\${c}`).replace(/\n/g, " ");
  const rows = outcomes.map((o) => {
    const detail = o.error ?? o.postGroupId ?? (o.status === "dry-run" ? "not sent" : "");
    return `| ${cell(o.version)} | ${o.status} | ${cell(detail ?? "")} | ${o.scheduledTime ?? ""} |`;
  });
  return [
    `### Publora: ${config.dryRun ? "dry run" : config.mode}`,
    "",
    "| Entry | Status | Post group / error | Scheduled |",
    "|---|---|---|---|",
    ...rows,
  ].join("\n");
}
