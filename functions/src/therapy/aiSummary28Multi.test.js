const {test} = require("node:test");
const assert = require("node:assert/strict");
const {_test} = require("./aiSummary28");
const flags = {FUNCTIONS_EMULATOR: "true",
  GCLOUD_PROJECT: "demo-lurems-followup",
  FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
  FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099", ENABLE_PRIVACY_17_QA: "true",
  ENABLE_DIARY_28_QA: "true", ENABLE_AI_CONTEXT_28_QA: "true",
  ENABLE_AI_CONSUMER_28_QA: "true", ENABLE_AI_DRAFT_28_QA: "true",
  ENABLE_AI_SUMMARY_28_QA: "true"};
const base = {action: "edit", therapyId: "therapy-test",
  draftId: "draft-123456789",
  draftVersion: 1, previewId: "preview-123456", revision: 0,
  operationId: "operation-123456", notes: " nota "};
function setup(fn) {
  const keys = [...Object.keys(flags), "ENABLE_AI_SUMMARY_MULTI_EMOTION_28_QA"];
  const previous = Object.fromEntries(
      keys.map((key) => [key, process.env[key]]));
  try {
    Object.assign(process.env, flags);
    delete process.env.ENABLE_AI_SUMMARY_MULTI_EMOTION_28_QA;
    fn();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

test("OFF preserves singular contract and ON requires explicit list", () => {
  setup(() => {
    const legacy = _test.input({...base, emotion: " Calma ", intensity: 4});
    assert.deepEqual(legacy.content,
        {emotion: "Calma", intensity: 4, notes: "nota"});
    assert.throws(() => _test.input({...base, emotions: []}));
    process.env.ENABLE_AI_SUMMARY_MULTI_EMOTION_28_QA = "true";
    const emotions = [{mood: " Calma ", intensity: 3},
      {mood: "Alegría", intensity: 7}];
    assert.deepEqual(_test.input({...base, emotions}).content,
        {emotions: [{mood: "Calma", intensity: 3},
          {mood: "Alegría", intensity: 7}], notes: "nota"});
    const context = {diary: [{emotions: [{mood: "Previo", intensity: 2}]}]};
    assert.deepEqual(_test.seedSummary(context, []).content,
        {emotions: [], notes: ""});
    assert.throws(() => _test.input({...base, emotion: "Calma", intensity: 2}));
    for (const bad of [[], [{mood: "", intensity: 1}],
      [{mood: "A", intensity: 0}], [{mood: "A", intensity: 11}],
      [{mood: "A", intensity: 2}, {mood: " a ", intensity: 3}],
      Array.from({length: 13}, (_, i) => ({mood: String(i), intensity: 1})),
      [{mood: "A", intensity: 2, extra: true}]]) {
      assert.throws(() => _test.input({...base, emotions: bad}));
    }
  });
});

test("multi-emotion replay rejects changed content", () => {
  setup(() => {
    process.env.ENABLE_AI_SUMMARY_MULTI_EMOTION_28_QA = "true";
    const data = _test.input(
        {...base, emotions: [{mood: "Calma", intensity: 3}]});
    const original = {id: "preview-123456", draftVersion: 1, sources: "x",
      revision: 0, content: {emotions: [], notes: ""}, history: []};
    let updated;
    const access = {tx: {update: (_ref, value) => {
      updated = value.summaryPreview;
    }}};
    const draft = {ref: {}, data: () => ({id: base.draftId, version: 1})};
    assert.equal(_test.edit(access, draft, original, data, 1).revision, 1);
    assert.equal(_test.edit(access, draft, updated, data, 2).revision, 1);
    const changed = _test.input(
        {...base, emotions: [{mood: "Calma", intensity: 4}]});
    assert.throws(() => _test.edit(access, draft, updated, changed, 2),
        {code: "already-exists"});
    assert.throws(() => _test.edit(access, draft, updated,
        {...data, operationId: "different-12345"}, 2), {code: "aborted"});
  });
});
