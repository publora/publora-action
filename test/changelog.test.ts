import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { newEntries, parseChangelog, toPlainText } from "../src/changelog.ts";

const KEEP_A_CHANGELOG = `# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Added
- Work in progress

## [1.2.0] - 2026-12-01

### Added
- Dark mode for the editor
- \`--json\` flag for the CLI

### Fixed
- Crash on empty input ([#42](https://github.com/acme/app/issues/42))

## [1.1.0] - 2026-11-02

### Changed
- Faster startup

[unreleased]: https://github.com/acme/app/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/acme/app/compare/v1.1.0...v1.2.0
`;

const RELEASE_PLEASE = `# Changelog

## [2.0.0](https://github.com/acme/app/compare/v1.9.0...v2.0.0) (2026-12-03)

### ⚠ BREAKING CHANGES

* **api:** drop Node 18

### Features

* **api:** add streaming responses ([#120](https://github.com/acme/app/issues/120)) ([3f2a9c1](https://github.com/acme/app/commit/3f2a9c1d))
`;

describe("parseChangelog", () => {
  test("reads Keep a Changelog entries and skips Unreleased", () => {
    const entries = parseChangelog(KEEP_A_CHANGELOG);
    assert.deepEqual(
      entries.map(({ key, version, date }) => ({ key, version, date })),
      [
        { key: "1.2.0", version: "1.2.0", date: "2026-12-01" },
        { key: "1.1.0", version: "1.1.0", date: "2026-11-02" },
      ],
    );
    assert.match(entries[0]?.body ?? "", /^### Added\n- Dark mode/);
  });

  test("reads release-please headings with compare links", () => {
    const [entry] = parseChangelog(RELEASE_PLEASE);
    assert.equal(entry?.version, "2.0.0");
    assert.equal(entry?.date, "2026-12-03");
    assert.equal(entry?.heading, "2.0.0 (2026-12-03)");
  });

  test("falls back to the heading when there is no version", () => {
    const [entry] = parseChangelog("## December update\n\n- New pricing page\n");
    assert.equal(entry?.version, "December update");
    assert.equal(entry?.key, "december update");
  });

  test("ignores headings inside fenced code", () => {
    const entries = parseChangelog("## 1.0.0\n\n```md\n## 0.9.0\n```\n");
    assert.equal(entries.length, 1);
    assert.match(entries[0]?.body ?? "", /## 0\.9\.0/);
  });

  test("handles CRLF line endings", () => {
    assert.equal(parseChangelog("## 1.0.0\r\n- a\r\n")[0]?.body, "- a");
  });
});

describe("newEntries", () => {
  test("returns only added entries, oldest first", () => {
    const before = parseChangelog("## 1.0.0\n- a\n");
    const after = parseChangelog("## 1.2.0\n- c\n## 1.1.0\n- b\n## 1.0.0\n- a\n");
    assert.deepEqual(newEntries(before, after).map((e) => e.version), ["1.1.0", "1.2.0"]);
  });

  test("an edited old entry is not new", () => {
    const before = parseChangelog("## 1.0.0\n- a\n");
    const after = parseChangelog("## 1.0.0\n- a, fixed typo\n");
    assert.deepEqual(newEntries(before, after), []);
  });

  test("moving Unreleased to a version makes that version new", () => {
    const before = parseChangelog("## [Unreleased]\n- a\n## [1.0.0]\n- z\n");
    const after = parseChangelog("## [Unreleased]\n\n## [1.1.0] - 2026-12-04\n- a\n## [1.0.0]\n- z\n");
    assert.deepEqual(newEntries(before, after).map((e) => e.version), ["1.1.0"]);
  });
});

describe("toPlainText", () => {
  test("turns markdown into text that reads well in a social post", () => {
    const [entry] = parseChangelog(KEEP_A_CHANGELOG);
    assert.equal(
      toPlainText(entry?.body ?? ""),
      "Added:\n• Dark mode for the editor\n• --json flag for the CLI\n\nFixed:\n• Crash on empty input (#42)",
    );
  });

  test("drops link reference definitions and commit hashes", () => {
    const [entry] = parseChangelog(RELEASE_PLEASE);
    assert.equal(
      toPlainText(entry?.body ?? ""),
      "⚠ BREAKING CHANGES:\n\n• api: drop Node 18\n\nFeatures:\n\n• api: add streaming responses (#120)",
    );
    assert.doesNotMatch(toPlainText("- a\n\n[1.0.0]: https://x.test/compare"), /https/);
  });

  test("keeps numbers that only look like commit hashes", () => {
    assert.equal(toPlainText("- Handles 1M rows (1000000)"), "• Handles 1M rows (1000000)");
  });

  test("keeps snake_case and nested bullets intact", () => {
    assert.equal(toPlainText("- rename max_posts\n  - nested *item*"), "• rename max_posts\n  • nested item");
  });

  test("keeps fenced code content without the fences", () => {
    assert.equal(toPlainText("```sh\nnpm i acme\n```"), "npm i acme");
  });
});
