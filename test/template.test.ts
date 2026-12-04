import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_TEMPLATE, render } from "../src/template.ts";

describe("render", () => {
  test("fills placeholders and collapses blank lines", () => {
    assert.equal(render(DEFAULT_TEMPLATE, { name: "app", version: "1.0.0", body: "" }), "app 1.0.0");
    assert.equal(render("{{ name }}: {{body}}", { name: "app", body: "x" }), "app: x");
  });

  test("rejects unknown placeholders, including inherited object keys", () => {
    assert.throws(() => render("{{nmae}}", { name: "app" }), /Unknown template placeholder: nmae/);
    assert.throws(() => render("{{constructor}}", {}), /constructor/);
  });

  test("does not evaluate placeholders inside values", () => {
    assert.equal(render("{{body}}", { body: "{{name}}", name: "x" }), "{{name}}");
  });
});
