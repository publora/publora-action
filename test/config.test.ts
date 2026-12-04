import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readConfig } from "../src/config.ts";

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
      changelog: "CHANGELOG.md",
      mode: "draft",
      scheduledTime: undefined,
      template: "{{name}} {{version}}\n\n{{body}}",
      maxPosts: 3,
      dryRun: false,
      githubToken: "ghs_token",
      apiUrl: "https://api.publora.com",
    });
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

  test("keeps the changelog path inside the repository", () => {
    assert.throws(() => config({ INPUT_CHANGELOG: "../secrets.md" }), /relative/);
    assert.throws(() => config({ INPUT_CHANGELOG: "/etc/passwd" }), /relative/);
    assert.equal(config({ INPUT_CHANGELOG: "docs/CHANGELOG.md" }).changelog, "docs/CHANGELOG.md");
  });

  test("schedule mode needs a future time with a time zone", () => {
    assert.throws(() => config({ INPUT_MODE: "schedule" }), /scheduled-time/);
    assert.throws(() => config({ INPUT_MODE: "schedule", "INPUT_SCHEDULED-TIME": "2027-01-15T09:00:00" }), /time zone/);
    assert.throws(() => config({ INPUT_MODE: "schedule", "INPUT_SCHEDULED-TIME": "2026-01-01T09:00:00Z" }), /past/);
    assert.equal(
      config({ INPUT_MODE: "schedule", "INPUT_SCHEDULED-TIME": "2027-01-15T10:00:00+01:00" }).scheduledTime,
      "2027-01-15T09:00:00.000Z",
    );
  });

  test("rejects scheduled-time outside schedule mode", () => {
    assert.throws(() => config({ "INPUT_SCHEDULED-TIME": "2027-01-15T09:00:00Z" }), /only used/);
  });

  test("validates mode, max-posts, dry-run and api-url", () => {
    assert.throws(() => config({ INPUT_MODE: "now" }), /mode/);
    assert.throws(() => config({ "INPUT_MAX-POSTS": "0" }), /max-posts/);
    assert.throws(() => config({ "INPUT_DRY-RUN": "yes" }), /dry-run/);
    assert.throws(() => config({ "INPUT_API-URL": "http://api.publora.com" }), /https/);
    assert.equal(config({ "INPUT_API-URL": "https://apidev.publora.com/" }).apiUrl, "https://apidev.publora.com");
  });
});
