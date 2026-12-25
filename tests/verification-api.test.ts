import { strict as assert } from "node:assert";
import { test } from "node:test";
import { handleVerificationApi } from "../src/lib/verification-api.js";

test("serves safe configuration metadata without exposing the key", async () => {
  const result = await handleVerificationApi("GET", undefined, "fsk_test_secret");

  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.body, {
    configured: true,
    testKey: true,
    liveKeyDisabled: false,
    costPerRecordINR: 5,
    maxBatchSize: 20,
  });
  assert.equal(JSON.stringify(result.body).includes("secret"), false);
});

test("rejects record lookups when a test key is not configured", async () => {
  const result = await handleVerificationApi(
    "POST",
    { identifiers: ["AAA-1234"] },
    undefined,
  );

  assert.equal(result.statusCode, 503);
  assert.match((result.body as { error: string }).error, /FILESURE_TEST_API_KEY/);
});

test("rejects malformed and oversized identifier batches before provider calls", async () => {
  const malformed = await handleVerificationApi(
    "POST",
    "{not json}",
    "fsk_test_mock",
  );
  const oversized = await handleVerificationApi(
    "POST",
    { identifiers: Array.from({ length: 21 }, () => "AAA-1234") },
    "fsk_test_mock",
  );

  assert.equal(malformed.statusCode, 400);
  assert.equal(oversized.statusCode, 400);
});

test("reports allowed methods for unsupported requests", async () => {
  const result = await handleVerificationApi("DELETE", undefined, undefined);

  assert.equal(result.statusCode, 405);
  assert.equal(result.allow, "GET, POST");
});
