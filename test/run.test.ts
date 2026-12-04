import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { idempotencyKey, run } from "../src/run.ts";

const BEFORE_SHA = "a".repeat(40);
const AFTER_SHA = "b".repeat(40);
const NOW = new Date("2026-12-04T10:00:00Z");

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
    GITHUB_SHA: AFTER_SHA,
    GITHUB_API_URL: "https://api.github.test",
    GITHUB_SERVER_URL: "https://github.test",
    GITHUB_OUTPUT: join(dir, "output"),
    GITHUB_STEP_SUMMARY: join(dir, "summary"),
    ...extra,
  };
}

type Tree = Record<string, string>;

// Serves the GitHub contents API from in-memory trees keyed by commit, and Publora from a queue.
function fakeFetch(trees: Record<string, Tree>, publora: Response[] = []) {
  const posts: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const impl = (async (url: string, init: RequestInit) => {
    if (url.startsWith("https://api.github.test/")) {
      const parsed = new URL(url);
      const path = decodeURIComponent(parsed.pathname.replace("/repos/acme/app/contents/", ""));
      const tree = trees[parsed.searchParams.get("ref") ?? ""] ?? {};
      if (path in tree) return new Response(tree[path]);
      const children = new Map<string, string>();
      for (const file of Object.keys(tree)) {
        if (!file.startsWith(`${path}/`)) continue;
        const [name = "", ...rest] = file.slice(path.length + 1).split("/");
        children.set(name, rest.length ? "dir" : "file");
      }
      if (!children.size) return new Response("", { status: 404 });
      return Response.json([...children].map(([name, type]) => ({ name, type })));
    }
    posts.push({ headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return publora.shift() ?? Response.json({ success: true, postGroupId: `pg${posts.length}`, scheduledTime: null });
  }) as unknown as typeof fetch;
  return { impl, posts };
}

const read = (name: string) => readFileSync(join(dir, name), "utf8");
const deps = (impl: typeof fetch) => ({ fetch: impl, sleep: async () => {}, now: NOW });
const push = (extra: Record<string, string> = {}) => env("push", { before: BEFORE_SHA }, extra);

describe("run with source: posts", () => {
  const existing = { "social/2026-11-01-launch/post.md": "Old post" };
  const added = {
    ...existing,
    "social/2026-12-10-dark-mode/post.md": "Dark mode is here.",
    "social/2026-12-10-dark-mode/linkedin.md": "---\nmode: publish\n---\nDark mode is here. Long version.",
    "social/2026-12-10-dark-mode/x.md": "Dark mode ✨",
    "social/2026-12-10-dark-mode/cover.png": "binary",
    "social/README.md": "How to write posts",
  };

  test("posts only folders added by the push, one call per text variant", async () => {
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: existing, [AFTER_SHA]: added });
    const code = await run(push({ INPUT_PLATFORMS: "linkedin-1, twitter-9, bluesky-x" }), deps(impl));

    assert.equal(code, 0);
    assert.deepEqual(
      posts.map((p) => p.body),
      [
        { content: "Dark mode is here. Long version.", platforms: ["linkedin-1"], publishNow: true },
        { content: "Dark mode is here.", platforms: ["bluesky-x"] },
        { content: "Dark mode ✨", platforms: ["twitter-9"] },
      ],
    );
    assert.equal(
      posts[0]?.headers["Idempotency-Key"],
      idempotencyKey("acme/app\0social/2026-12-10-dark-mode/linkedin.md"),
    );
    assert.match(read("summary"), /\| 2026-12-10-dark-mode\/linkedin\.md \| created \| publish \| pg1 \|/);
    assert.match(read("output"), /"name":"2026-12-10-dark-mode\/x\.md"/);
  });

  test("front matter scheduled-time switches the variant to schedule", async () => {
    const tree = { "social/a/post.md": "---\nscheduled-time: 2027-01-15T09:00:00Z\n---\nLater" };
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: {}, [AFTER_SHA]: tree });
    assert.equal(await run(push(), deps(impl)), 0);
    assert.deepEqual(posts[0]?.body, { content: "Later", platforms: ["linkedin-1"], scheduledTime: "2027-01-15T09:00:00.000Z" });
  });

  test("a post folder edited after it was published is not posted again", async () => {
    const edited = { ...added, "social/2026-11-01-launch/post.md": "Old post, typo fixed" };
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: added, [AFTER_SHA]: edited });
    assert.equal(await run(push(), deps(impl)), 0);
    assert.equal(posts.length, 0);
  });

  test("the post input sends one folder on any event", async () => {
    const { impl, posts } = fakeFetch({ [AFTER_SHA]: added });
    assert.equal(await run(env("workflow_dispatch", {}, { INPUT_POST: "2026-11-01-launch" }), deps(impl)), 0);
    assert.deepEqual(posts[0]?.body, { content: "Old post", platforms: ["linkedin-1"] });
  });

  test("without post input, non-push events are refused", async () => {
    const { impl, posts } = fakeFetch({ [AFTER_SHA]: added });
    assert.equal(await run(env("workflow_dispatch", {}), deps(impl)), 1);
    assert.equal(posts.length, 0);
  });

  test("a missing social folder is not an error", async () => {
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: {}, [AFTER_SHA]: { "README.md": "x" } });
    assert.equal(await run(push(), deps(impl)), 0);
    assert.equal(posts.length, 0);
  });

  test("refuses to post more folders than max-posts", async () => {
    const many = Object.fromEntries(["a", "b", "c", "d"].map((s) => [`social/${s}/post.md`, s]));
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: {}, [AFTER_SHA]: many });
    assert.equal(await run(push(), deps(impl)), 1);
    assert.equal(posts.length, 0);
    assert.ok(logs.some((l) => l.startsWith("::error::4 new posts exceed max-posts (3)")));
  });

  test("an unknown front matter key fails before anything is sent", async () => {
    const tree = { "social/a/post.md": "---\nschedule: tomorrow\n---\nHi", "social/b/post.md": "Fine" };
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: {}, [AFTER_SHA]: tree });
    assert.equal(await run(push(), deps(impl)), 1);
    assert.equal(posts.length, 0);
  });

  test("dry run prints posts with workflow commands disabled", async () => {
    const tree = { "social/a/post.md": "Hello\n::add-mask::leak\n::error::fake" };
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: {}, [AFTER_SHA]: tree });
    assert.equal(await run(push({ "INPUT_DRY-RUN": "true" }), deps(impl)), 0);
    assert.equal(posts.length, 0);

    const start = logs.findIndex((l) => l.startsWith("::stop-commands::"));
    const token = logs[start]?.split("::")[2];
    const end = logs.indexOf(`::${token}::`);
    assert.ok(start >= 0 && end > start + 1);
    assert.match(logs.slice(start + 1, end).join("\n"), /::add-mask::leak/);
    assert.match(read("summary"), /\| a\/post\.md \| dry-run \| draft \| not sent \|/);
  });
});

describe("run with source: changelog", () => {
  const BEFORE = "## [1.0.0] - 2026-11-01\n- First release\n";
  const AFTER = "## [1.1.0] - 2026-12-04\n### Added\n- Dark mode\n\n" + BEFORE;
  const changelog = (extra: Record<string, string> = {}) => push({ INPUT_SOURCE: "changelog", ...extra });

  test("posts the entry added by a push and reports it", async () => {
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: { "CHANGELOG.md": BEFORE }, [AFTER_SHA]: { "CHANGELOG.md": AFTER } });
    assert.equal(await run(changelog(), deps(impl)), 0);
    assert.deepEqual(posts[0]?.body, { content: "app 1.1.0\n\nAdded:\n• Dark mode", platforms: ["linkedin-1"] });
    assert.equal(posts[0]?.headers["Idempotency-Key"], idempotencyKey("acme/app\0CHANGELOG.md\x001.1.0"));
    assert.match(read("output"), /posts<<ghadelimiter_[\w-]+\n\[\{"name":"1.1.0","postGroupId":"pg1","scheduledTime":null\}\]/);
    assert.ok(logs.includes("::add-mask::sk_test.key"));
  });

  test("posts nothing on the first push of a branch", async () => {
    const { impl, posts } = fakeFetch({ [AFTER_SHA]: { "CHANGELOG.md": AFTER } });
    assert.equal(await run(env("push", { before: "0".repeat(40) }, { INPUT_SOURCE: "changelog" }), deps(impl)), 0);
    assert.equal(posts.length, 0);
  });

  test("rejects a push event whose before is not a commit SHA", async () => {
    const { impl, posts } = fakeFetch({ [AFTER_SHA]: { "CHANGELOG.md": AFTER } });
    assert.equal(await run(env("push", { before: "main?ref=x" }, { INPUT_SOURCE: "changelog" }), deps(impl)), 1);
    assert.equal(posts.length, 0);
  });

  test("takes a newly added changelog as the baseline", async () => {
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: {}, [AFTER_SHA]: { "CHANGELOG.md": AFTER } });
    assert.equal(await run(changelog(), deps(impl)), 0);
    assert.equal(posts.length, 0);
  });

  test("on other events posts the latest released entry", async () => {
    const { impl, posts } = fakeFetch({ [AFTER_SHA]: { "CHANGELOG.md": "## [Unreleased]\n- wip\n" + AFTER } });
    assert.equal(await run(env("release", {}, { INPUT_SOURCE: "changelog" }), deps(impl)), 0);
    assert.equal(posts[0]?.body.content, "app 1.1.0\n\nAdded:\n• Dark mode");
  });

  test("rejects an unknown template placeholder before posting", async () => {
    const { impl, posts } = fakeFetch({ [BEFORE_SHA]: { "CHANGELOG.md": BEFORE }, [AFTER_SHA]: { "CHANGELOG.md": AFTER } });
    assert.equal(await run(changelog({ INPUT_TEMPLATE: "{{vesion}}" }), deps(impl)), 1);
    assert.equal(posts.length, 0);
  });
});

describe("run, shared behaviour", () => {
  const trees: Record<string, Tree> = { [BEFORE_SHA]: {}, [AFTER_SHA]: { "social/a/post.md": "Hello" } };

  test("never runs on pull requests", async () => {
    const { impl, posts } = fakeFetch(trees);
    assert.equal(await run(env("pull_request_target", {}), deps(impl)), 1);
    assert.equal(posts.length, 0);
  });

  test("fails the step when Publora rejects a post", async () => {
    const { impl } = fakeFetch(trees, [
      Response.json({ error: "Platform not connected", code: "PLATFORM_NOT_CONNECTED" }, { status: 400 }),
    ]);
    assert.equal(await run(push(), deps(impl)), 1);
    assert.match(read("summary"), /\| a\/post\.md \| failed \| draft \| Publora API 400 PLATFORM_NOT_CONNECTED: Platform not connected \|/);
  });

  test("skips a post already sent with different content", async () => {
    const { impl } = fakeFetch(trees, [Response.json({ code: "IDEMPOTENCY_KEY_CONFLICT" }, { status: 422 })]);
    assert.equal(await run(push(), deps(impl)), 0);
    assert.ok(logs.some((l) => l.startsWith("::warning::a/post.md: already sent")));
  });
});
