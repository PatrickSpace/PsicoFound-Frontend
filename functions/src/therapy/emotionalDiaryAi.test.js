const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createEmotionalDiaryAi} = require("./emotionalDiaryAi");

test("disabled or non-demo entry never invokes the injected core", async () => {
  let calls = 0;
  const handler = createEmotionalDiaryAi({runDemo: () => {
    calls++;
  }});
  const previous = process.env.ENABLE_EMOTIONAL_DIARY_AI;
  try {
    delete process.env.ENABLE_EMOTIONAL_DIARY_AI;
    await assert.rejects(handler({}), (error) =>
      error.details.reason === "diary_ai_disabled");
    process.env.ENABLE_EMOTIONAL_DIARY_AI = "true";
    await assert.rejects(handler({}), (error) =>
      error.details.reason === "diary_ai_not_configured");
    assert.equal(calls, 0);
  } finally {
    if (previous === undefined) delete process.env.ENABLE_EMOTIONAL_DIARY_AI;
    else process.env.ENABLE_EMOTIONAL_DIARY_AI = previous;
  }
});

test("demo gate delegates only when controls are complete", async () => {
  const flags = {ENABLE_EMOTIONAL_DIARY_AI: "true", FUNCTIONS_EMULATOR: "true",
    GCLOUD_PROJECT: "demo-lurems-followup",
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
    ENABLE_PRIVACY_17_QA: "true", ENABLE_DIARY_28_QA: "true",
    ENABLE_AI_CONTEXT_28_QA: "true", ENABLE_AI_CONSUMER_28_QA: "true",
    ENABLE_AI_DRAFT_28_QA: "true", ENABLE_LUMIS_28_QA: "true",
    ENABLE_AI_DRAFT_LUMIS_28_QA: "true",
    ENABLE_AI_PROVIDER_CONTRACT_28_QA: "true"};
  const keys = [...Object.keys(flags), "ENABLE_AI_OPENAI_TRANSPORT_28_QA",
    "ENABLE_AI_REAL_PROVIDER_28"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  let calls = 0;
  try {
    Object.assign(process.env, flags);
    delete process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA;
    delete process.env.ENABLE_AI_REAL_PROVIDER_28;
    const handler = createEmotionalDiaryAi({runDemo: async () => ++calls});
    assert.equal(await handler({}), 1);
    for (const key of ["ENABLE_AI_OPENAI_TRANSPORT_28_QA",
      "ENABLE_AI_REAL_PROVIDER_28"]) {
      process.env[key] = "true";
      await assert.rejects(handler({}), (error) =>
        error.details.reason === "diary_ai_not_configured");
      delete process.env[key];
    }
    process.env.FUNCTIONS_EMULATOR = "false";
    await assert.rejects(handler({}), (error) =>
      error.details.reason === "diary_ai_not_configured");
    assert.equal(calls, 1);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
