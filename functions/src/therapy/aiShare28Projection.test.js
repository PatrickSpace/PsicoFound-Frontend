const {test} = require("node:test");
const assert = require("node:assert/strict");
const {_test, localAiShare28Enabled} = require("./aiShare28");

test("shared summary keeps patient notes only", () => {
  assert.deepEqual(_test.projectSummary({emotion: "Calma", intensity: 3,
    notes: "privada", context: "privado"}),
  {emotion: "Calma", intensity: 3, notes: "privada"});
  assert.deepEqual(_test.projectSummary({emotions: [{mood: "Calma",
    intensity: 3, note: "privada"}], notes: "privada"}),
  {emotions: [{mood: "Calma", intensity: 3}], notes: "privada"});
  assert.equal(localAiShare28Enabled({}), false);
});
