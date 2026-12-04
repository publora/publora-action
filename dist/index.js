// src/run.ts
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// src/changelog.ts
var VERSION_PATTERN = /\bv?(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\b/, DATE = /\b(\d{4}-\d{2}-\d{2})\b/, FENCE = /^\s*(```|~~~)/;
function parseChangelog(markdown) {
  let entries = [], current = null, inFence = !1, flush = () => {
    if (current)
      entries.push(toEntry(current.heading, current.lines));
    current = null;
  };
  for (let line of markdown.replace(/\r\n?/g, `
`).split(`
`)) {
    if (FENCE.test(line))
      inFence = !inFence;
    if (!inFence && /^#{1,2}\s/.test(line)) {
      if (flush(), line.startsWith("## "))
        current = { heading: line.slice(3).trim(), lines: [] };
      continue;
    }
    current?.lines.push(line);
  }
  return flush(), entries.filter((entry) => !/\bunreleased\b/i.test(entry.heading));
}
function toEntry(rawHeading, lines) {
  let heading = stripInline(rawHeading), version = heading.match(VERSION_PATTERN)?.[1] ?? "";
  return {
    key: version || heading.toLowerCase(),
    heading,
    version: version || heading,
    date: heading.match(DATE)?.[1] ?? "",
    body: lines.join(`
`).trim()
  };
}
function newEntries(before, after) {
  let seen = new Set(before.map((entry) => entry.key));
  return after.filter((entry) => !seen.has(entry.key)).reverse();
}
function stripInline(text) {
  return text.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]/g, "$1").replace(/<(https?:\/\/[^>\s]+)>/g, "$1").replace(/(\*\*|__)(.+?)\1/g, "$2").replace(/(^|[\s(])\*(\S(?:.*?\S)?)\*(?=[\s).,!?:;]|$)/g, "$1$2").replace(/`([^`]+)`/g, "$1").trim();
}
function toPlainText(body) {
  let out = [], inFence = !1;
  for (let line of body.split(`
`)) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    if (/^\s*\[[^\]]+\]:\s+\S+/.test(line))
      continue;
    let heading = line.match(/^#{3,6}\s+(.*)$/);
    if (heading) {
      out.push(`${stripInline(heading[1] ?? "")}:`);
      continue;
    }
    if (!line.trim() && out.at(-1)?.endsWith(":"))
      continue;
    let bullet = line.match(/^(\s*)[-*+]\s+(.*)$/), text = bullet ? `${bullet[1]}• ${stripInline(bullet[2] ?? "")}` : stripInline(line);
    out.push(text.replace(/\s*\((?=[0-9]*[a-f])[0-9a-f]{7,40}\)/g, "").trimEnd());
  }
  return out.join(`
`).replace(/\n{3,}/g, `

`).trim();
}

// src/runner.ts
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
function getInput(name, env = process.env) {
  return (env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] ?? "").trim();
}
function escapeData(value) {
  return value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}
function mask(secret) {
  if (secret)
    console.log(`::add-mask::${escapeData(secret)}`);
}
function info(message) {
  console.log(message);
}
function notice(message) {
  console.log(`::notice::${escapeData(message)}`);
}
function warning(message) {
  console.log(`::warning::${escapeData(message)}`);
}
function error(message) {
  console.log(`::error::${escapeData(message)}`);
}
function printUntrusted(title, text) {
  let token = randomUUID();
  console.log(`::group::${escapeData(title)}`), console.log(`::stop-commands::${token}`), console.log(text), console.log(`::${token}::`), console.log("::endgroup::");
}
function setOutput(name, value, env = process.env) {
  let file = env.GITHUB_OUTPUT;
  if (!file)
    return;
  let delimiter = `ghadelimiter_${randomUUID()}`;
  appendFileSync(file, `${name}<<${delimiter}
${value}
${delimiter}
`);
}
function appendSummary(markdown, env = process.env) {
  let file = env.GITHUB_STEP_SUMMARY;
  if (file)
    appendFileSync(file, `${markdown}
`);
}

// src/template.ts
var DEFAULT_TEMPLATE = `{{name}} {{version}}

{{body}}`, PLACEHOLDER = /\{\{\s*([\w-]+)\s*\}\}/g;
function render(template, values) {
  let unknown = [...template.matchAll(PLACEHOLDER)].map((match) => match[1] ?? "").filter((name) => !Object.hasOwn(values, name));
  if (unknown.length)
    throw Error(`Unknown template placeholder: ${[...new Set(unknown)].join(", ")}. Available: ${Object.keys(values).join(", ")}`);
  return template.replace(PLACEHOLDER, (_, name) => values[name] ?? "").replace(/\n{3,}/g, `

`).trim();
}

// src/config.ts
var MODES = ["draft", "schedule", "publish"], SOURCES = ["posts", "changelog"], DEFAULT_PATH = { posts: "social", changelog: "CHANGELOG.md" }, PLATFORM_ID = /^[a-z0-9]+-[^\s/?#]+$/;
function resolveSchedule(rawMode, rawTime, now) {
  let mode = rawMode || "draft";
  if (!MODES.includes(mode))
    throw Error(`\`mode\` must be one of: ${MODES.join(", ")}.`);
  if (mode !== "schedule") {
    if (rawTime)
      throw Error("`scheduled-time` is only used with `mode: schedule`.");
    return { mode };
  }
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(rawTime) || Number.isNaN(Date.parse(rawTime)))
    throw Error("Mode `schedule` needs `scheduled-time` in ISO 8601 with a time zone, e.g. 2027-01-15T09:00:00Z.");
  if (Date.parse(rawTime) <= now.getTime())
    throw Error(`\`scheduled-time\` ${rawTime} is in the past.`);
  return { mode, scheduledTime: new Date(rawTime).toISOString() };
}
function readConfig(env, now = /* @__PURE__ */ new Date) {
  let input = (name) => getInput(name, env), apiKey = input("api-key");
  if (!apiKey)
    throw Error("Input `api-key` is required. Store the key as a repository secret.");
  let platforms = [...new Set(input("platforms").split(/[\s,]+/).filter(Boolean))];
  if (!platforms.length)
    throw Error("Input `platforms` is required: one or more Publora connection IDs.");
  let invalid = platforms.filter((id) => !PLATFORM_ID.test(id));
  if (invalid.length)
    throw Error(`Invalid platform ID: ${invalid.join(", ")}. Expected IDs like linkedin-Tz9W5i6ZYG.`);
  let source = input("source") || "posts";
  if (!SOURCES.includes(source))
    throw Error(`Input \`source\` must be one of: ${SOURCES.join(", ")}.`);
  let path = (input("path") || DEFAULT_PATH[source]).replace(/\/+$/, "");
  if (path.startsWith("/") || path.split("/").includes(".."))
    throw Error("Input `path` must be relative to the repository root.");
  let post = input("post");
  if (post && (source !== "posts" || !/^[\w.-]+$/.test(post) || post.startsWith(".")))
    throw Error("Input `post` takes a folder name inside `path` and works only with `source: posts`.");
  let maxPosts = Number(input("max-posts") || "3");
  if (!Number.isInteger(maxPosts) || maxPosts < 1)
    throw Error("Input `max-posts` must be a positive integer.");
  let dryRunRaw = (input("dry-run") || "false").toLowerCase();
  if (dryRunRaw !== "true" && dryRunRaw !== "false")
    throw Error("Input `dry-run` must be true or false.");
  let apiUrl = (input("api-url") || "https://api.publora.com").replace(/\/+$/, "");
  if (!apiUrl.startsWith("https://"))
    throw Error("Input `api-url` must use https.");
  let githubToken = input("github-token");
  if (!githubToken)
    throw Error("Input `github-token` is empty.");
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
    apiUrl
  };
}

// src/github.ts
async function getContent(repo, path, ref, accept, fetchImpl) {
  let encodedPath = path.split("/").map(encodeURIComponent).join("/"), url = `${repo.apiUrl}/repos/${repo.repository}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`, response = await fetchImpl(url, {
    headers: {
      Accept: accept,
      Authorization: `Bearer ${repo.token}`,
      "X-GitHub-Api-Version": "2022-11-28"
    },
    signal: AbortSignal.timeout(30000)
  });
  if (response.status === 404)
    return null;
  if (!response.ok)
    throw Error(`GitHub API returned ${response.status} for ${path}@${ref.slice(0, 12)}. The token needs \`contents: read\` on this repository.`);
  return response;
}
async function readFile(repo, path, ref, fetchImpl = fetch) {
  let response = await getContent(repo, path, ref, "application/vnd.github.raw+json", fetchImpl);
  return response ? response.text() : null;
}
async function listDir(repo, path, ref, fetchImpl = fetch) {
  let response = await getContent(repo, path, ref, "application/vnd.github+json", fetchImpl);
  if (!response)
    return null;
  let body = await response.json();
  if (!Array.isArray(body))
    throw Error(`${path} is a file, expected a directory.`);
  return body.map((entry) => ({
    name: String(entry.name),
    type: String(entry.type)
  }));
}

// src/posts.ts
var FRONTMATTER_KEYS = /* @__PURE__ */ new Set(["mode", "scheduled-time"]), NETWORK_ALIASES = { x: "twitter" };
function parseFrontmatter(source) {
  let normalized = source.replace(/^﻿/, "").replace(/\r\n?/g, `
`), match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!match)
    return { meta: {}, text: normalized.trim() };
  let meta = {};
  for (let line of (match[1] ?? "").split(`
`)) {
    if (!line.trim() || line.trimStart().startsWith("#"))
      continue;
    let pair = line.match(/^([\w-]+):\s*(.*?)\s*$/);
    if (!pair)
      throw Error(`Cannot read front matter line: ${line}`);
    let [, key = "", rawValue = ""] = pair;
    if (!FRONTMATTER_KEYS.has(key))
      throw Error(`Unknown front matter key \`${key}\`. Allowed: ${[...FRONTMATTER_KEYS].join(", ")}.`);
    meta[key] = rawValue.replace(/^(["'])(.*)\1$/, "$2");
  }
  return { meta, text: normalized.slice(match[0].length).trim() };
}
function networkOf(file) {
  let name = file.replace(/\.md$/, "");
  return NETWORK_ALIASES[name] ?? name;
}
function planVariants(files, platforms) {
  let byFile = /* @__PURE__ */ new Map, uncovered = [], networkFiles = new Map(files.filter((f) => f.name !== "post.md").map((f) => [networkOf(f.name), f.name])), hasDefault = files.some((f) => f.name === "post.md");
  for (let id of platforms) {
    let file = networkFiles.get(id.split("-")[0] ?? "") ?? (hasDefault ? "post.md" : void 0);
    if (!file) {
      uncovered.push(id);
      continue;
    }
    byFile.set(file, [...byFile.get(file) ?? [], id]);
  }
  let variants = files.filter((f) => byFile.has(f.name)).map((f) => ({ file: f.name, ...parseFrontmatter(f.source), platforms: byFile.get(f.name) ?? [] })), unusedFiles = files.filter((f) => !byFile.has(f.name)).map((f) => f.name);
  return { variants, unusedFiles, uncovered };
}

// src/version.ts
var VERSION = "1.0.0";

// src/publora.ts
class PubloraError extends Error {
  status;
  code;
  constructor(message, status, code) {
    super(message);
    this.status = status, this.code = code;
  }
}
var RETRY_DELAYS_MS = [2000, 5000, 1e4];
function buildBody(request) {
  let body = { content: request.content, platforms: request.platforms };
  if (request.mode === "publish")
    body.publishNow = !0;
  if (request.mode === "schedule")
    body.scheduledTime = request.scheduledTime;
  return body;
}
async function createPost(request, fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  let body = JSON.stringify(buildBody(request));
  for (let attempt = 0;; attempt++) {
    let response = null, failure;
    try {
      response = await fetchImpl(`${request.apiUrl}/api/v1/create-post`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": `publora-action/${VERSION}`,
          "x-publora-key": request.apiKey,
          "Idempotency-Key": request.idempotencyKey
        },
        body,
        signal: AbortSignal.timeout(30000)
      });
    } catch (err) {
      failure = err;
    }
    let retryable = !response || response.status === 409 || response.status === 429 || response.status >= 500, delay = RETRY_DELAYS_MS[attempt];
    if (retryable && delay !== void 0) {
      await sleep(delay);
      continue;
    }
    if (!response)
      throw new PubloraError(`Publora API is unreachable: ${String(failure)}`, 0);
    let payload = await response.json().catch(() => ({}));
    if (response.ok)
      return {
        status: "created",
        postGroupId: typeof payload.postGroupId === "string" ? payload.postGroupId : null,
        scheduledTime: typeof payload.scheduledTime === "string" ? payload.scheduledTime : null,
        warnings: Array.isArray(payload.warnings) ? payload.warnings.map((w) => String(w.message ?? w)) : []
      };
    let code = typeof payload.code === "string" ? payload.code : void 0;
    if (response.status === 422 && code === "IDEMPOTENCY_KEY_CONFLICT")
      return { status: "duplicate" };
    let message = typeof payload.error === "string" ? payload.error : response.statusText;
    throw new PubloraError(`Publora API ${response.status}${code ? ` ${code}` : ""}: ${message}`, response.status, code);
  }
}

// src/run.ts
var ZERO_SHA = /^0+$/, COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

class Stop extends Error {
}
async function run(env, deps) {
  let config;
  try {
    config = readConfig(env, deps.now);
  } catch (err) {
    return error(err.message), 1;
  }
  mask(config.apiKey);
  let eventName = env.GITHUB_EVENT_NAME ?? "";
  if (eventName.startsWith("pull_request"))
    return error(`publora-action does not run on ${eventName}: it would post changes that are not merged.`), 1;
  let drafts;
  try {
    let ctx = {
      env,
      config,
      repo: { apiUrl: env.GITHUB_API_URL ?? "https://api.github.com", token: config.githubToken, repository: env.GITHUB_REPOSITORY ?? "" },
      sha: env.GITHUB_SHA ?? "",
      before: eventName === "push" ? pushBefore(env) : null,
      fetch: deps.fetch,
      now: deps.now ?? /* @__PURE__ */ new Date
    };
    drafts = config.source === "posts" ? await postDrafts(ctx) : await changelogDrafts(ctx);
  } catch (err) {
    if (err instanceof Stop)
      return notice(err.message), finish([], config, env);
    return error(err.message), 1;
  }
  if (!drafts.length)
    return info(`Nothing new in ${config.path}.`), finish([], config, env);
  let outcomes = [];
  for (let draft of drafts) {
    if (!draft.content) {
      outcomes.push({ label: draft.label, mode: draft.mode, status: "failed", error: "post text is empty" });
      continue;
    }
    if (config.dryRun) {
      printUntrusted(`Dry run: ${draft.label} → ${draft.platforms.join(", ")}`, draft.content), outcomes.push({ label: draft.label, mode: draft.mode, status: "dry-run" });
      continue;
    }
    try {
      let result = await createPost({ apiUrl: config.apiUrl, apiKey: config.apiKey, idempotencyKey: idempotencyKey(draft.key), ...draft }, deps.fetch, deps.sleep);
      if (result.status === "duplicate") {
        warning(`${draft.label}: already sent to Publora with different content in the last 24 hours. Skipped.`), outcomes.push({ label: draft.label, mode: draft.mode, status: "duplicate" });
        continue;
      }
      result.warnings.forEach((message) => warning(`${draft.label}: ${message}`)), outcomes.push({ label: draft.label, mode: draft.mode, status: "created", postGroupId: result.postGroupId, scheduledTime: result.scheduledTime });
    } catch (err) {
      let message = err instanceof PubloraError ? err.message : String(err);
      error(`${draft.label}: ${message}`), outcomes.push({ label: draft.label, mode: draft.mode, status: "failed", error: message });
    }
  }
  return finish(outcomes, config, env);
}
function pushBefore(env) {
  let before = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? "", "utf8")).before ?? "";
  if (!before || ZERO_SHA.test(before))
    throw new Stop("No previous commit to compare with (new branch). Nothing to post.");
  if (!COMMIT_SHA.test(before))
    throw Error("The push event has no valid `before` commit SHA.");
  return before;
}
function checkLimit(count, what, config) {
  if (count > config.maxPosts)
    throw Error(`${count} new ${what} exceed max-posts (${config.maxPosts}). Nothing was posted. Raise max-posts if this is intended.`);
}
async function postDrafts(ctx) {
  let { config, repo, sha } = ctx, folders = async (ref) => (await listDir(repo, config.path, ref, ctx.fetch))?.filter((e) => e.type === "dir").map((e) => e.name) ?? null, slugs;
  if (config.post)
    slugs = [config.post];
  else if (ctx.before) {
    let current = await folders(sha);
    if (current === null)
      throw new Stop(`${config.path}/ does not exist at this commit. Nothing to post.`);
    let previous = new Set(await folders(ctx.before) ?? []);
    slugs = current.filter((name) => !previous.has(name)).sort();
  } else
    throw Error("With `source: posts`, run on push or set the `post` input to the folder to send.");
  checkLimit(slugs.length, "posts", config);
  let drafts = [];
  for (let slug of slugs) {
    let dir = `${config.path}/${slug}`, entries = await listDir(repo, dir, sha, ctx.fetch);
    if (entries === null)
      throw Error(`${dir}/ not found at ${sha.slice(0, 12)}.`);
    let names = entries.filter((e) => e.type === "file" && e.name.endsWith(".md")).map((e) => e.name).sort(), files = await Promise.all(names.map(async (name) => ({ name, source: await readFile(repo, `${dir}/${name}`, sha, ctx.fetch) ?? "" }))), plan = planVariants(files, config.platforms);
    if (plan.unusedFiles.length)
      warning(`${dir}: no connection in \`platforms\` uses ${plan.unusedFiles.join(", ")}.`);
    if (plan.uncovered.length)
      notice(`${dir}: no post.md and no network file for ${plan.uncovered.join(", ")}; skipped.`);
    for (let variant of plan.variants) {
      let time = variant.meta["scheduled-time"] ?? "", schedule = variant.meta.mode || time ? resolveSchedule(variant.meta.mode ?? (time ? "schedule" : config.mode), time, ctx.now) : { mode: config.mode, scheduledTime: config.scheduledTime };
      drafts.push({
        label: `${slug}/${variant.file}`,
        key: `${repo.repository}\x00${dir}/${variant.file}`,
        content: variant.text,
        platforms: variant.platforms,
        ...schedule
      });
    }
  }
  return drafts;
}
async function changelogDrafts(ctx) {
  let { config, repo, sha, env } = ctx, current = await readFile(repo, config.path, sha, ctx.fetch);
  if (current === null)
    throw Error(`${config.path} not found at ${sha.slice(0, 12)}.`);
  let after = parseChangelog(current), entries = after.slice(0, 1);
  if (ctx.before) {
    let previous = await readFile(repo, config.path, ctx.before, ctx.fetch);
    if (previous === null)
      throw new Stop(`${config.path} was added in this push; its entries are taken as the baseline. Nothing to post.`);
    entries = newEntries(parseChangelog(previous), after);
  }
  checkLimit(entries.length, "changelog entries", config);
  let [, name = repo.repository] = repo.repository.split("/"), url = `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${repo.repository}/blob/${sha}/${config.path}`;
  return entries.map((entry) => ({
    label: entry.version,
    key: `${repo.repository}\x00${config.path}\x00${entry.key}`,
    content: render(config.template, {
      name,
      repository: repo.repository,
      version: entry.version,
      title: entry.heading,
      date: entry.date,
      body: toPlainText(entry.body),
      url
    }),
    platforms: config.platforms,
    mode: config.mode,
    scheduledTime: config.scheduledTime
  }));
}
function idempotencyKey(key) {
  return `publora-action-${createHash("sha256").update(key).digest("hex")}`;
}
function finish(outcomes, config, env) {
  let posts = outcomes.filter((o) => o.status === "created").map(({ label, postGroupId, scheduledTime }) => ({ name: label, postGroupId, scheduledTime }));
  if (setOutput("posts", JSON.stringify(posts), env), setOutput("count", String(posts.length), env), outcomes.length)
    appendSummary(summary(outcomes, config), env);
  return outcomes.some((o) => o.status === "failed") ? 1 : 0;
}
function summary(outcomes, config) {
  let cell = (value) => value.replace(/[|<>]/g, (c) => `\\${c}`).replace(/\n/g, " "), rows = outcomes.map((o) => {
    let detail = o.error ?? o.postGroupId ?? (o.status === "dry-run" ? "not sent" : "");
    return `| ${cell(o.label)} | ${o.status} | ${o.mode ?? ""} | ${cell(detail ?? "")} | ${o.scheduledTime ?? ""} |`;
  });
  return [
    `### Publora${config.dryRun ? ": dry run" : ""}`,
    "",
    "| Post | Status | Mode | Post group / error | Scheduled |",
    "|---|---|---|---|---|",
    ...rows
  ].join(`
`);
}

// src/main.ts
process.exitCode = await run(process.env, { fetch });
