const {test} = require("node:test");
const assert = require("node:assert/strict");
const {validBudgetSnapshot, readBudgetForGrant} = require("./budgetPolicy");
const snapshot = (budgetMicros) => ({source: "admin31", version: 1,
  currency: "PEN", lumis: 100, budgetMicros});
test("100 Lumis cannot exceed two PEN", async () => {
  assert.equal(validBudgetSnapshot(snapshot(2_000_000)), true);
  assert.equal(validBudgetSnapshot(snapshot(2_010_000)), false);
  const version = {version: 1, currency: "PEN", lumis: 100,
    freeCrisisLumis: 50, penMinor: 201};
  const ref = {collection: () => ({doc: () => ({version: true})})};
  const tx = {get: async (r) =>
    ({data: () => r.version ? version : {version: 1}})};
  const db = {projectId: "demo-lurems-31", doc: () => ref};
  const env = {ENABLE_LUMIS_31_WEB_QA: "true", GCLOUD_PROJECT: db.projectId};
  await assert.rejects(readBudgetForGrant(tx, db, env),
      {code: "failed-precondition"});
  version.penMinor = 200;
  assert.equal((await readBudgetForGrant(tx, db, env)).budgetMicros, 2_000_000);
});
