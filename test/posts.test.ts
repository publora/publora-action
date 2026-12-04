import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseFrontmatter, planVariants } from "../src/posts.ts";

describe("parseFrontmatter", () => {
  test("returns the text unchanged when there is no front matter", () => {
    assert.deepEqual(parseFrontmatter("\nHello\n"), { meta: {}, text: "Hello" });
  });

  test("reads allowed keys, quotes, comments and CRLF", () => {
    const source = '---\r\n# when\r\nmode: schedule\r\nscheduled-time: "2027-01-15T09:00:00Z"\r\n---\r\nHello\r\n';
    assert.deepEqual(parseFrontmatter(source), {
      meta: { mode: "schedule", "scheduled-time": "2027-01-15T09:00:00Z" },
      text: "Hello",
    });
  });

  test("rejects unknown keys so typos do not pass silently", () => {
    assert.throws(() => parseFrontmatter("---\nschedule: tomorrow\n---\nHi"), /Unknown front matter key `schedule`/);
  });

  test("keeps a horizontal rule inside the text", () => {
    assert.equal(parseFrontmatter("Intro\n\n---\n\nMore").text, "Intro\n\n---\n\nMore");
  });
});

describe("planVariants", () => {
  const files = [
    { name: "linkedin.md", source: "Long LinkedIn text" },
    { name: "post.md", source: "Default text" },
    { name: "x.md", source: "Short text" },
  ];

  test("gives each connection its network file, others get post.md", () => {
    const plan = planVariants(files, ["linkedin-1", "linkedin-2", "twitter-9", "bluesky-did:plc:a"]);
    assert.deepEqual(
      plan.variants.map(({ file, text, platforms }) => ({ file, text, platforms })),
      [
        { file: "linkedin.md", text: "Long LinkedIn text", platforms: ["linkedin-1", "linkedin-2"] },
        { file: "post.md", text: "Default text", platforms: ["bluesky-did:plc:a"] },
        { file: "x.md", text: "Short text", platforms: ["twitter-9"] },
      ],
    );
    assert.deepEqual(plan.unusedFiles, []);
    assert.deepEqual(plan.uncovered, []);
  });

  test("without post.md, only networks with their own file get the post", () => {
    const plan = planVariants([{ name: "linkedin.md", source: "Hi" }], ["linkedin-1", "twitter-9"]);
    assert.deepEqual(plan.variants.map((v) => v.platforms), [["linkedin-1"]]);
    assert.deepEqual(plan.uncovered, ["twitter-9"]);
  });

  test("reports files that no connection uses", () => {
    const plan = planVariants(files, ["linkedin-1"]);
    assert.deepEqual(plan.unusedFiles, ["post.md", "x.md"]);
  });
});
