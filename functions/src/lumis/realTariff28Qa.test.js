const {test} = require("node:test");
const assert = require("node:assert/strict");
const {quoteCeiling} = require("./realTariff28Qa");
const policy = {status: "approved", provider: "openai", version: "synthetic-v1",
  model: "synthetic-model", allowedModels: ["synthetic-model"],
  source: "https://example.test/tariff", fxSource: "synthetic-fx",
  taxReference: "synthetic-tax", validFromMs: 1, validUntilMs: 100,
  fxMicroPenPerUsd: 4_000_000, taxPpm: 180_000,
  inputNanoUsd: 100, cachedInputNanoUsd: 10, outputNanoUsd: 500};
test("uses conservative limits with explicit conversion and tax", () => {
  const limits = {inputTokens: 1000, maxOutputTokens: 100};
  assert.equal(quoteCeiling(policy, limits, 10), 708);
  const small = {inputTokens: 1, maxOutputTokens: 1};
  assert.throws(() => quoteCeiling(policy, small, 100));
  assert.throws(() =>
    quoteCeiling({...policy, fxMicroPenPerUsd: 0}, small, 10));
  assert.throws(() => quoteCeiling({...policy, allowedModels: []}, small, 10));
  assert.throws(() => quoteCeiling(policy, {
    inputTokens: 100_000_000, maxOutputTokens: 1,
  }, 10), RangeError);
});
