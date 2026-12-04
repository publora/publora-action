import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readConfig, resolveSchedule } from "../src/config.ts";

const NOW = new Date("2026-12-04T10:00:00Z");
const base = {
  "INPUT_API-KEY": "sk_test.key",
  INPUT_PLATFORMS: "linkedin-Tz9W5i6ZYG",
  "INPUT_GITHUB-TOKEN": "ghs_token",
};

const config = (extra: Record<string, string> = {}) => readConfig({ ...base, ...extra }, NOW);

describe("readConfig", () => {
  test("applies defaults", () => {
    assert.deepEqual(config(), {
      apiKey: "sk_test.key",
      platforms: ["linkedin-Tz9W5i6ZYG"],
      source: "posts",
      path: "social",
      post: "",
      mode: "draft",
      template: "{{name}} {{version}}\n\n{{body}}",
      maxPosts: 3,
      dryRun: false,
      githubToken: "ghs_token",
      apiUrl: "https://api.publora.com",
    });
  });

  test("defaults path to CHANGELOG.md for the changelog source", () => {
    assert.equal(config({ INPUT_SOURCE: "changelog" }).path, "CHANGELOG.md");
    assert.throws(() => config({ INPUT_SOURCE: "blog" }), /source/);
  });

  test("splits platforms on commas and newlines and removes duplicates", () => {
    const { platforms } = config({ INPUT_PLATFORMS: "x-1, linkedin-2\nbluesky-did:plc:abc\nx-1" });
    assert.deepEqual(platforms, ["x-1", "linkedin-2", "bluesky-did:plc:abc"]);
  });

  test("rejects malformed platform IDs", () => {
    assert.throws(() => config({ INPUT_PLATFORMS: "LinkedIn" }), /Invalid platform ID: LinkedIn/);
  });

  test("requires the API key", () => {
    assert.throws(() => config({ "INPUT_API-KEY": "" }), /api-key/);
  });

  test("keeps the path inside the repository", () => {
    assert.throws(() => config({ INPUT_PATH: "../secrets" }), /relative/);
    assert.throws(() => config({ INPUT_PATH: "/etc" }), /relative/);
    assert.equal(config({ INPUT_PATH: "docs/social/" }).path, "docs/social");
  });

  test("accepts a single post folder name only for the posts source", () => {
    assert.equal(config({ INPUT_POST: "2026-12-10-dark-mode" }).post, "2026-12-10-dark-mode");
    assert.throws(() => config({ INPUT_POST: "a/b" }), /folder name/);
    assert.throws(() => config({ INPUT_POST: ".." }), /folder name/);
    assert.throws(() => config({ INPUT_POST: "x", INPUT_SOURCE: "changelog" }), /source: posts/);
  });

  test("validates max-posts, dry-run and api-url", () => {
    assert.throws(() => config({ "INPUT_MAX-POSTS": "0" }), /max-posts/);
    assert.throws(() => config({ "INPUT_DRY-RUN": "yes" }), /dry-run/);
    assert.throws(() => config({ "INPUT_API-URL": "http://api.publora.com" }), /https/);
    assert.equal(config({ "INPUT_API-URL": "https://apidev.publora.com/" }).apiUrl, "https://apidev.publora.com");
  });
});

describe("resolveSchedule", () => {
  test("schedule mode needs a future time with a time zone", () => {
    assert.throws(() => resolveSchedule("schedule", "", NOW), /scheduled-time/);
    assert.throws(() => resolveSchedule("schedule", "2027-01-15T09:00:00", NOW), /time zone/);
    assert.throws(() => resolveSchedule("schedule", "2026-01-01T09:00:00Z", NOW), /past/);
    assert.deepEqual(resolveSchedule("schedule", "2027-01-15T10:00:00+01:00", NOW), {
      mode: "schedule",
      scheduledTime: "2027-01-15T09:00:00.000Z",
    });
  });

  test("rejects unknown modes and a time outside schedule mode", () => {
    assert.throws(() => resolveSchedule("now", "", NOW), /mode/);
    assert.throws(() => resolveSchedule("draft", "2027-01-15T09:00:00Z", NOW), /only used/);
    assert.deepEqual(resolveSchedule("", "", NOW), { mode: "draft" });
  });
});
