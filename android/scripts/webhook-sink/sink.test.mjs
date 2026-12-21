import assert from "node:assert/strict";
import { test } from "node:test";
import { maskHeaders, statusFor, summarizeBody } from "./sink.mjs";

test("masks every header value that is not known to be plain", () => {
  const masked = maskHeaders({ authorization: "Bearer secret", "x-api-key": "k", "content-type": "application/json" });
  assert.deepEqual(masked, {
    authorization: "<masked 13 chars>",
    "x-api-key": "<masked 1 chars>",
    "content-type": "application/json",
  });
});

test("replaces attachment contents by their length", () => {
  const body = summarizeBody(JSON.stringify({ id: "m1", attachments: [{ fileName: "a.png", contentBase64: "AAAA" }] }));
  assert.deepEqual(body, { id: "m1", attachments: [{ fileName: "a.png", contentBase64: "<4 base64 chars>" }] });
});

test("keeps a body that is not JSON as text", () => {
  assert.deepEqual(summarizeBody("hello"), { unparsed: "hello" });
});

test("answers 200 on /hook, the given status on /status, and 404 elsewhere", () => {
  assert.equal(statusFor("/hook", "k"), 200);
  assert.equal(statusFor("/status/500", "k"), 500);
  assert.equal(statusFor("/status/401", "k"), 401);
  assert.equal(statusFor("/other", "k"), 404);
});

test("/flaky/<n> fails the first n requests of each Idempotency-Key", () => {
  const counts = new Map();
  assert.equal(statusFor("/flaky/2", "a", counts), 503);
  assert.equal(statusFor("/flaky/2", "b", counts), 503);
  assert.equal(statusFor("/flaky/2", "a", counts), 503);
  assert.equal(statusFor("/flaky/2", "a", counts), 200);
  assert.equal(statusFor("/flaky/2", "b", counts), 503);
});
