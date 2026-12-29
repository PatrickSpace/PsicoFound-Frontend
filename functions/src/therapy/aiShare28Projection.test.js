const {test} = require("node:test");
const assert = require("node:assert/strict");
const {_test, localAiShare28Enabled} = require("./aiShare28");

test("shared projection excludes private notes and unrelated fields", () => {
  assert.deepEqual(_test.projectSummary({emotion: "Calma", intensity: 3,
    notes: "privada", context: "privado"}),
  {emotion: "Calma", intensity: 3});
  assert.deepEqual(_test.projectSummary({emotions: [{mood: "Calma",
    intensity: 3, note: "privada"}], notes: "privada"}),
  {emotions: [{mood: "Calma", intensity: 3}]});
  assert.equal(localAiShare28Enabled({}), false);
});
