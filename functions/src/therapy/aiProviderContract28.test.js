const {test, after} = require("node:test");
const assert = require("node:assert/strict");
const {enabled, runFixtureProvider} = require("./aiProviderContract28");
const keys = ["ENABLE_AI_PROVIDER_CONTRACT_28_QA", "ENABLE_AI_REAL_PROVIDER_28",
  "ENABLE_PRIVACY_17_QA", "ENABLE_DIARY_28_QA", "ENABLE_AI_CONTEXT_28_QA",
  "FUNCTIONS_EMULATOR", "GCLOUD_PROJECT", "FIRESTORE_EMULATOR_HOST",
  "FIREBASE_AUTH_EMULATOR_HOST"];
const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
after(() => keys.forEach((key) => original[key] === undefined ?
  delete process.env[key] : process.env[key] = original[key]));
function activate() {
  Object.assign(process.env, {ENABLE_AI_PROVIDER_CONTRACT_28_QA: "true",
    ENABLE_PRIVACY_17_QA: "true", ENABLE_DIARY_28_QA: "true",
    ENABLE_AI_CONTEXT_28_QA: "true", FUNCTIONS_EMULATOR: "true",
    GCLOUD_PROJECT: "demo-lurems-followup",
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099"});
  delete process.env.ENABLE_AI_REAL_PROVIDER_28;
}
const context = {diary: [{emotions: [{mood: "Calma", intensity: 3}],
  note: "privada"}], goals: [{description: "no enviar"}],
orientation: "no enviar", survey: {reason: "no enviar"}};
const limits = {inputTokens: 100, maxOutputTokens: 96};
const usage = {input: 100, cachedInput: 64, output: 4, reasoning: 0};
const args = {context, prompt: "hola", limits, onDispatch: () => {}};

test("provider contract is opt-in and rejects real mode", async () => {
  activate(); assert.equal(enabled(), true);
  delete process.env.ENABLE_AI_PROVIDER_CONTRACT_28_QA;
  await assert.rejects(runFixtureProvider(args));
  activate(); process.env.ENABLE_AI_REAL_PROVIDER_28 = "true";
  await assert.rejects(runFixtureProvider(args));
});

test("fixture response has bounded usage and minimum context", async () => {
  activate(); let sent;
  const result = await runFixtureProvider({...args, transport: (value) => {
    sent = value; return {answer: "bien", usage};
  }});
  assert.deepEqual(result, {answer: "bien", usage});
  assert.deepEqual(sent.context,
      {diary: [{emotions: context.diary[0].emotions}]});
  assert.doesNotMatch(JSON.stringify(sent), /privada|no enviar/);
});

test("invalid, failed and timed-out usage fails closed", async () => {
  activate();
  for (const value of [null, {answer: "bien"}, {answer: "", usage},
    {answer: "bien", usage: {...usage, cachedInput: 101}},
    {answer: "bien", usage: {...usage, input: 101}},
    {answer: "bien", usage: {...usage, output: 0}},
    {answer: "bien", usage: {...usage, output: 97}},
    {answer: "bien", usage, extra: true}]) {
    await assert.rejects(runFixtureProvider({...args, transport: () => value}));
  }
  await assert.rejects(runFixtureProvider({...args, transport: () => {
    throw new Error("Fallo sintético");
  }}));
  await assert.rejects(runFixtureProvider({...args, timeoutMs: 5,
    transport: () => new Promise(() => {})}));
});
