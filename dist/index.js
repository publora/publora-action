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
var MODES = ["draft", "schedule", "publish"], PLATFORM_ID = /^[a-z0-9]+-[^\s/?#]+$/;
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
  let changelog = input("changelog") || "CHANGELOG.md";
  if (changelog.startsWith("/") || changelog.split("/").includes(".."))
    throw Error("Input `changelog` must be a path relative to the repository root.");
  let mode = input("mode") || "draft";
  if (!MODES.includes(mode))
    throw Error(`Input \`mode\` must be one of: ${MODES.join(", ")}.`);
  let scheduledTime, rawTime = input("scheduled-time");
  if (mode === "schedule") {
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(rawTime) || Number.isNaN(Date.parse(rawTime)))
      throw Error("Mode `schedule` needs `scheduled-time` in ISO 8601 with a time zone, e.g. 2027-01-15T09:00:00Z.");
    if (Date.parse(rawTime) <= now.getTime())
      throw Error(`\`scheduled-time\` ${rawTime} is in the past.`);
    scheduledTime = new Date(rawTime).toISOString();
  } else if (rawTime)
    throw Error("`scheduled-time` is only used with `mode: schedule`.");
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
    changelog,
    mode,
    scheduledTime,
    template: input("template") || DEFAULT_TEMPLATE,
    maxPosts,
    dryRun: dryRunRaw === "true",
    githubToken,
    apiUrl
  };
}

// src/github.ts
async function readRepoFile({ apiUrl, token, repository, path, ref }, fetchImpl = fetch) {
  let encodedPath = path.split("/").map(encodeURIComponent).join("/"), url = `${apiUrl}/repos/${repository}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`, response = await fetchImpl(url, {
    headers: {
      Accept: "application/vnd.github.raw+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28"
    },
    signal: AbortSignal.timeout(30000)
  });
  if (response.status === 404)
    return null;
  if (!response.ok)
    throw Error(`GitHub API returned ${response.status} for ${path}@${ref.slice(0, 12)}. The token needs \`contents: read\` on this repository.`);
  return response.text();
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
  let repository = env.GITHUB_REPOSITORY ?? "", sha = env.GITHUB_SHA ?? "", read = (ref) => readRepoFile({ apiUrl: env.GITHUB_API_URL ?? "https://api.github.com", token: config.githubToken, repository, path: config.changelog, ref }, deps.fetch), entries;
  try {
    let current = await read(sha);
    if (current === null)
      return error(`${config.changelog} not found at ${sha.slice(0, 12)}.`), 1;
    let after = parseChangelog(current);
    if (eventName === "push") {
      let before = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? "", "utf8")).before ?? "";
      if (!before || ZERO_SHA.test(before))
        return notice("No previous commit to compare with (new branch). Nothing to post."), finish([], config, env);
      if (!COMMIT_SHA.test(before))
        return error("The push event has no valid `before` commit SHA."), 1;
      let previous = await read(before);
      if (previous === null)
        return notice(`${config.changelog} was added in this push; its entries are taken as the baseline. Nothing to post.`), finish([], config, env);
      entries = newEntries(parseChangelog(previous), after);
    } else
      entries = after.slice(0, 1);
  } catch (err) {
    return error(err.message), 1;
  }
  if (!entries.length)
    return info(`No new entries in ${config.changelog}.`), finish([], config, env);
  if (entries.length > config.maxPosts)
    return error(`${entries.length} new changelog entries exceed max-posts (${config.maxPosts}). Nothing was posted. Raise max-posts if this is intended.`), 1;
  let [, name = repository] = repository.split("/"), url = `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${repository}/blob/${sha}/${config.changelog}`, outcomes = [];
  for (let entry of entries) {
    let content;
    try {
      content = render(config.template, {
        name,
        repository,
        version: entry.version,
        title: entry.heading,
        date: entry.date,
        body: toPlainText(entry.body),
        url
      });
    } catch (err) {
      return error(err.message), 1;
    }
    if (!content) {
      outcomes.push({ version: entry.version, status: "failed", error: "rendered post is empty" });
      continue;
    }
    if (config.dryRun) {
      printUntrusted(`Dry run: ${entry.version}`, content), outcomes.push({ version: entry.version, status: "dry-run" });
      continue;
    }
    try {
      let result = await createPost({
        apiUrl: config.apiUrl,
        apiKey: config.apiKey,
        idempotencyKey: idempotencyKey(repository, config.changelog, entry.key),
        content,
        platforms: config.platforms,
        mode: config.mode,
        scheduledTime: config.scheduledTime
      }, deps.fetch, deps.sleep);
      if (result.status === "duplicate") {
        warning(`${entry.version}: already sent to Publora with different content in the last 24 hours. Skipped.`), outcomes.push({ version: entry.version, status: "duplicate" });
        continue;
      }
      result.warnings.forEach((message) => warning(`${entry.version}: ${message}`)), outcomes.push({ version: entry.version, status: "created", postGroupId: result.postGroupId, scheduledTime: result.scheduledTime });
    } catch (err) {
      let message = err instanceof PubloraError ? err.message : String(err);
      error(`${entry.version}: ${message}`), outcomes.push({ version: entry.version, status: "failed", error: message });
    }
  }
  return finish(outcomes, config, env);
}
function idempotencyKey(repository, path, entryKey) {
  return `publora-action-${createHash("sha256").update(`${repository}\x00${path}\x00${entryKey}`).digest("hex")}`;
}
function finish(outcomes, config, env) {
  let posts = outcomes.filter((o) => o.status === "created").map(({ version, postGroupId, scheduledTime }) => ({ version, postGroupId, scheduledTime }));
  if (setOutput("posts", JSON.stringify(posts), env), setOutput("count", String(posts.length), env), outcomes.length)
    appendSummary(summary(outcomes, config), env);
  return outcomes.some((o) => o.status === "failed") ? 1 : 0;
}
function summary(outcomes, config) {
  let cell = (value) => value.replace(/[|<>]/g, (c) => `\\${c}`).replace(/\n/g, " "), rows = outcomes.map((o) => {
    let detail = o.error ?? o.postGroupId ?? (o.status === "dry-run" ? "not sent" : "");
    return `| ${cell(o.version)} | ${o.status} | ${cell(detail ?? "")} | ${o.scheduledTime ?? ""} |`;
  });
  return [
    `### Publora: ${config.dryRun ? "dry run" : config.mode}`,
    "",
    "| Entry | Status | Post group / error | Scheduled |",
    "|---|---|---|---|",
    ...rows
  ].join(`
`);
}

// src/main.ts
process.exitCode = await run(process.env, { fetch });
