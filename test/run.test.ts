import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { idempotencyKey, run } from "../src/run.ts";

const BEFORE_SHA = "a".repeat(40);
const BEFORE = "## [1.0.0] - 2026-11-01\n- First release\n";
const AFTER = "## [1.1.0] - 2026-12-04\n### Added\n- Dark mode\n\n" + BEFORE;

let dir: string;
let logs: string[];
const originalLog = console.log;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "publora-action-"));
  logs = [];
  console.log = (line: string) => logs.push(line);
});
afterEach(() => {
  console.log = originalLog;
});

function env(eventName: string, event: object, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const eventPath = join(dir, "event.json");
  writeFileSync(eventPath, JSON.stringify(event));
  writeFileSync(join(dir, "output"), "");
  writeFileSync(join(dir, "summary"), "");
  return {
    "INPUT_API-KEY": "sk_test.key",
    INPUT_PLATFORMS: "linkedin-1",
    "INPUT_GITHUB-TOKEN": "ghs_token",
    INPUT_TEMPLATE: "{{name}} {{version}}\n\n{{body}}",
    GITHUB_EVENT_NAME: eventName,
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_REPOSITORY: "acme/app",
    GITHUB_SHA: "after-sha",
    GITHUB_API_URL: "https://api.github.test",
    GITHUB_SERVER_URL: "https://github.test",
    GITHUB_OUTPUT: join(dir, "output"),
    GITHUB_STEP_SUMMARY: join(dir, "summary"),
    ...extra,
  };
}

function fakeFetch(files: Record<string, string | null>, publora: Response[] = []) {
  const posts: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const impl = (async (url: string, init: RequestInit) => {
    if (url.startsWith("https://api.github.test/")) {
      const ref = new URL(url).searchParams.get("ref") ?? "";
      const content = files[ref];
      return content == null ? new Response("", { status: 404 }) : new Response(content);
    }
    posts.push({ headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return publora.shift() ?? new Response(JSON.stringify({ success: true, postGroupId: `pg${posts.length}` }));
  }) as unknown as typeof fetch;
  return { impl, posts };
}

const read = (name: string) => readFileSync(join(dir, name), "utf8");
const deps = (impl: typeof fetch) => ({ fetch: impl, sleep: async () => {} });

describe("run", () => {
  test("posts the entry added by a push and reports it", async () => {
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: BEFORE, "after-sha": AFTER });
    const code = await run(env("push", { before: BEFORE_SHA }), deps(impl));

    assert.equal(code, 0);
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0]?.body, { content: "app 1.1.0\n\nAdded:\n• Dark mode", platforms: ["linkedin-1"] });
    assert.equal(posts[0]?.headers["Idempotency-Key"], idempotencyKey("acme/app", "CHANGELOG.md", "1.1.0"));
    assert.match(read("output"), /posts<<ghadelimiter_[\w-]+\n\[\{"version":"1.1.0","postGroupId":"pg1","scheduledTime":null\}\]/);
    assert.match(read("summary"), /\| 1\.1\.0 \| created \| pg1 \|/);
    assert.ok(logs.includes("::add-mask::sk_test.key"));
  });

  test("posts nothing on the first push of a branch", async () => {
    const { impl, posts } = fakeFetch({ "after-sha": AFTER });
    assert.equal(await run(env("push", { before: "0".repeat(40) }), deps(impl)), 0);
    assert.equal(posts.length, 0);
  });

  test("rejects a push event whose before is not a commit SHA", async () => {
    const { impl, posts } = fakeFetch({ "after-sha": AFTER });
    assert.equal(await run(env("push", { before: "main?ref=x" }), deps(impl)), 1);
    assert.equal(posts.length, 0);
  });

  test("takes a newly added changelog as the baseline", async () => {
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: null, "after-sha": AFTER });
    assert.equal(await run(env("push", { before: BEFORE_SHA }), deps(impl)), 0);
    assert.equal(posts.length, 0);
  });

  test("posts nothing when the changelog did not gain entries", async () => {
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: AFTER, "after-sha": AFTER.replace("Dark mode", "Dark theme") });
    assert.equal(await run(env("push", { before: BEFORE_SHA }), deps(impl)), 0);
    assert.equal(posts.length, 0);
    assert.match(read("output"), /count<<ghadelimiter_[\w-]+\n0\n/);
  });

  test("refuses to post more entries than max-posts", async () => {
    const many = "## 1.4.0\n- d\n## 1.3.0\n- c\n## 1.2.0\n- b\n## 1.1.0\n- a\n" + BEFORE;
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: BEFORE, "after-sha": many });
    assert.equal(await run(env("push", { before: BEFORE_SHA }), deps(impl)), 1);
    assert.equal(posts.length, 0);
    assert.ok(logs.some((l) => l.startsWith("::error::4 new changelog entries exceed max-posts (3)")));
  });

  test("never runs on pull requests", async () => {
    const { impl, posts } = fakeFetch({ "after-sha": AFTER });
    assert.equal(await run(env("pull_request_target", {}), deps(impl)), 1);
    assert.equal(posts.length, 0);
  });

  test("on other events posts the latest released entry", async () => {
    const { impl, posts } = fakeFetch({ "after-sha": "## [Unreleased]\n- wip\n" + AFTER });
    assert.equal(await run(env("release", {}), deps(impl)), 0);
    assert.equal(posts[0]?.body.content, "app 1.1.0\n\nAdded:\n• Dark mode");
  });

  test("dry run prints the post with workflow commands disabled", async () => {
    const hostile = "## 1.1.0\n- ::add-mask::leak\n- ::error::fake\n" + BEFORE;
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: BEFORE, "after-sha": hostile });
    assert.equal(await run(env("push", { before: BEFORE_SHA }, { "INPUT_DRY-RUN": "true" }), deps(impl)), 0);
    assert.equal(posts.length, 0);

    const start = logs.findIndex((l) => l.startsWith("::stop-commands::"));
    const token = logs[start]?.split("::")[2];
    const end = logs.indexOf(`::${token}::`);
    assert.ok(start >= 0 && end > start + 1);
    assert.match(logs.slice(start + 1, end).join("\n"), /::add-mask::leak/);
    assert.match(read("summary"), /\| 1\.1\.0 \| dry-run \| not sent \|/);
  });

  test("fails the step when Publora rejects a post", async () => {
    const { impl } = fakeFetch({ [BEFORE_SHA]: BEFORE, "after-sha": AFTER }, [
      new Response(JSON.stringify({ error: "Platform not connected", code: "PLATFORM_NOT_CONNECTED" }), { status: 400 }),
    ]);
    assert.equal(await run(env("push", { before: BEFORE_SHA }), deps(impl)), 1);
    assert.match(read("summary"), /\| 1\.1\.0 \| failed \| Publora API 400 PLATFORM_NOT_CONNECTED: Platform not connected \|/);
  });

  test("skips an entry already sent with different content", async () => {
    const { impl } = fakeFetch({ [BEFORE_SHA]: BEFORE, "after-sha": AFTER }, [
      new Response(JSON.stringify({ code: "IDEMPOTENCY_KEY_CONFLICT" }), { status: 422 }),
    ]);
    assert.equal(await run(env("push", { before: BEFORE_SHA }), deps(impl)), 0);
    assert.ok(logs.some((l) => l.startsWith("::warning::1.1.0: already sent")));
  });

  test("rejects an unknown template placeholder before posting", async () => {
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: BEFORE, "after-sha": AFTER });
    const code = await run(env("push", { before: BEFORE_SHA }, { INPUT_TEMPLATE: "{{vesion}}" }), deps(impl));
    assert.equal(code, 1);
    assert.equal(posts.length, 0);
  });
});
