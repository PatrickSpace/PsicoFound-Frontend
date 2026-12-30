const {test} = require("node:test");
const assert = require("node:assert/strict");
const {prepareOpenAi28Qa} = require("./aiOpenAi28Qa");
const policy = {status: "approved", provider: "openai", version: "qa",
  model: "synthetic-model", allowedModels: ["synthetic-model"],
  source: "https://example.test/rates", fxSource: "qa", taxReference: "qa",
  validFromMs: 1, validUntilMs: Number.MAX_SAFE_INTEGER,
  fxMicroPenPerUsd: 4_000_000, taxPpm: 180_000,
  inputNanoUsd: 100, cachedInputNanoUsd: 10, outputNanoUsd: 500,
  countCostStatus: "approved_fixed", countCostPenMicros: 0,
  countCostReference: "synthetic"};

test("QA rejects oversized input and incomplete tariff before dispatch", () => {
  const before = {...process.env};
  process.env.FUNCTIONS_EMULATOR = "true";
  process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA = "true";
  let calls = 0;
  const fetch = () => {
    calls++;
  };
  try {
    assert.throws(() => prepareOpenAi28Qa({policy, fetch}, "😀".repeat(550)));
    assert.throws(() => prepareOpenAi28Qa({policy: {}, fetch}, "hola"));
    process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA = "false";
    assert.throws(() => prepareOpenAi28Qa({policy, fetch}, "hola"));
    assert.equal(calls, 0);
  } finally {
    process.env = before;
  }
});

test("QA sends bounded fields and requires total usage", async () => {
  const before = {...process.env};
  process.env.FUNCTIONS_EMULATOR = "true";
  process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA = "true";
  let sent;
  try {
    const operation = prepareOpenAi28Qa({policy, fetch: async (_, options) => {
      sent = JSON.parse(options.body);
      return {ok: true, json: async () => ({id: "resp_synthetic",
        model: policy.model, status: "completed", usage: {
          input_tokens: 5, output_tokens: 4, total_tokens: 8,
          input_tokens_details: {cached_tokens: 0},
          output_tokens_details: {reasoning_tokens: 0},
        }, output: []})};
    }}, "hola");
    await assert.rejects(operation.send(() => {}), /no conciliable/);
    assert.deepEqual(Object.keys(sent).sort(), ["input", "instructions",
      "max_output_tokens", "model", "reasoning", "store", "truncation"]);
    assert.equal(sent.max_output_tokens, 96);
    assert.equal(sent.store, false);
    assert.equal(sent.truncation, "disabled");
  } finally {
    process.env = before;
  }
});

test("counter uses matching input and rejects excessive counts", async () => {
  const before = {...process.env};
  process.env.FUNCTIONS_EMULATOR = "true";
  process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA = "true";
  let body;
  try {
    const operation = prepareOpenAi28Qa({policy,
      fetch: async (url, options) => {
        assert.equal(url, "https://api.openai.com/v1/responses/input_tokens");
        assert.equal(options.redirect, "error");
        body = JSON.parse(options.body);
        return {ok: true, json: async () => ({input_tokens: 2001})};
      }}, "hola");
    await assert.rejects(operation.count(() => {}), /fuera de límite/);
    assert.deepEqual(Object.keys(body).sort(),
        ["input", "instructions", "model"]);
    assert.equal(body.input, "hola");
  } finally {
    process.env = before;
  }
});
