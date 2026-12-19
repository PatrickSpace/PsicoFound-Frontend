import assert from "node:assert/strict";
import { test } from "node:test";
import { canEditLongTermGoalsInQa, goalStatusLabel, isLongTermGoal, previousGoalVersions } from "../../src/utils/longTermGoals.js";

test("keeps explicit long-term goals separate from legacy objectives", () => {
  assert.equal(isLongTermGoal({ goalType: "long_term" }), true);
  assert.equal(isLongTermGoal({}), false);
  assert.equal(isLongTermGoal({ goalType: "short_term" }), false);
  assert.equal(goalStatusLabel("active"), "En curso");
  assert.equal(goalStatusLabel("achieved"), "Lograda");
});

test("shows prior saved wording in descending order, excluding the current version", () => {
  const progressHistory = [
    { version: 1, title: "Primera versión" }, { version: 3, title: "Meta vigente" },
    { version: 2, title: "Segunda versión" }, { version: 4, title: "Versión inesperada" },
  ];
  assert.deepEqual(previousGoalVersions({ version: 3, progressHistory }).map((v) => v.title),
    ["Segunda versión", "Primera versión"]);
  assert.equal(progressHistory[0].version, 1);
});


test("only the current QA profile can opt in from the exact preview origin", () => {
  const qa = { origin: "https://psico-found-frontend.vercel.app", uid: "synthetic-a",
    profileUid: "synthetic-a", profile: { qaLongTermGoals: true } };
  assert.equal(canEditLongTermGoalsInQa(qa), true);
  assert.equal(canEditLongTermGoalsInQa({ ...qa, origin: "https://app.lurems.lat" }), false);
  assert.equal(canEditLongTermGoalsInQa({ ...qa, uid: "synthetic-b" }), false);
  assert.equal(canEditLongTermGoalsInQa({ ...qa, profile: { qaLongTermGoals: "true" } }), false);
});
