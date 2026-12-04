import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { buildBody, createPost, type PostRequest } from "../src/publora.ts";
import { VERSION } from "../src/version.ts";
import pkg from "../package.json" with { type: "json" };

const request: PostRequest = {
  apiUrl: "https://api.publora.com",
  apiKey: "sk_test.key",
  idempotencyKey: "publora-action-abc",
  content: "app 1.0.0",
  platforms: ["linkedin-1"],
  mode: "draft",
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const noSleep = async () => {};

function fakeFetch(...responses: Array<Response | Error>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("unexpected request");
    if (next instanceof Error) throw next;
    return next;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("buildBody", () => {
  test("maps modes onto the create-post contract", () => {
    assert.deepEqual(buildBody(request), { content: "app 1.0.0", platforms: ["linkedin-1"] });
    assert.equal(buildBody({ ...request, mode: "publish" }).publishNow, true);
    assert.equal(
      buildBody({ ...request, mode: "schedule", scheduledTime: "2027-01-15T09:00:00.000Z" }).scheduledTime,
      "2027-01-15T09:00:00.000Z",
    );
  });
});

describe("createPost", () => {
  test("sends the key, idempotency key and user agent", async () => {
    const { impl, calls } = fakeFetch(json(200, { success: true, postGroupId: "pg1", scheduledTime: null }));
    const result = await createPost(request, impl, noSleep);

    assert.deepEqual(result, { status: "created", postGroupId: "pg1", scheduledTime: null, warnings: [] });
    assert.equal(calls[0]?.url, "https://api.publora.com/api/v1/create-post");
    const headers = calls[0]?.init.headers as Record<string, string>;
    assert.equal(headers["x-publora-key"], "sk_test.key");
    assert.equal(headers["Idempotency-Key"], "publora-action-abc");
    assert.equal(headers["User-Agent"], `publora-action/${VERSION}`);
  });

  test("retries network errors, 409, 429 and 5xx with the same body", async () => {
    const { impl, calls } = fakeFetch(
      new TypeError("fetch failed"),
      json(503, {}),
      json(409, { code: "IDEMPOTENCY_IN_FLIGHT" }),
      json(200, { success: true, postGroupId: "pg1" }),
    );
    assert.equal((await createPost(request, impl, noSleep)).status, "created");
    assert.equal(calls.length, 4);
    assert.equal(new Set(calls.map((c) => c.init.body)).size, 1);
  });

  test("gives up after three retries", async () => {
    const { impl } = fakeFetch(json(500, {}), json(500, {}), json(500, {}), json(500, { error: "boom" }));
    await assert.rejects(createPost(request, impl, noSleep), /Publora API 500: boom/);
  });

  test("does not retry client errors and reports the API code", async () => {
    const { impl, calls } = fakeFetch(json(403, { error: "Monthly limit reached", code: "POST_LIMIT_REACHED" }));
    await assert.rejects(createPost(request, impl, noSleep), /403 POST_LIMIT_REACHED: Monthly limit reached/);
    assert.equal(calls.length, 1);
  });

  test("treats an idempotency conflict as an already sent entry", async () => {
    const { impl } = fakeFetch(json(422, { code: "IDEMPOTENCY_KEY_CONFLICT" }));
    assert.deepEqual(await createPost(request, impl, noSleep), { status: "duplicate" });
  });

  test("passes API warnings through", async () => {
    const { impl } = fakeFetch(json(200, { success: true, postGroupId: "pg1", warnings: [{ message: "clamped" }] }));
    const result = await createPost(request, impl, noSleep);
    assert.deepEqual(result.status === "created" && result.warnings, ["clamped"]);
  });
});

test("VERSION matches package.json", () => {
  assert.equal(VERSION, pkg.version);
});
