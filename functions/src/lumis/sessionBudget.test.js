const assert = require("node:assert/strict");
const {test, after} = require("node:test");
const {initializeApp, deleteApp} = require("firebase-admin/app");
const {getFirestore} = require("firebase-admin/firestore");
const {applySessionBudget, localLumisEnabled, SESSION_BUDGET_V1} =
  require("./sessionBudget");

const demo = "demo-lurems-followup";
const local = {
  ENABLE_LUMIS_28_QA: "true",
  FUNCTIONS_EMULATOR: "true",
  GCLOUD_PROJECT: demo,
  FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
  FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
};

test("V1 maps 100 Lumis to two PEN without floating point", () => {
  assert.deepEqual(SESSION_BUDGET_V1, {
    version: 1, currency: "PEN", lumis: 100, budgetMicros: 2_000_000,
  });
  assert.ok(Object.isFrozen(SESSION_BUDGET_V1));
});

test("Lumis refuses unsafe or disabled targets", async () => {
  assert.equal(localLumisEnabled(local), true);
  for (const key of Object.keys(local)) {
    assert.equal(localLumisEnabled({...local, [key]: undefined}), false);
  }
  assert.ok(!localLumisEnabled({...local, GCLOUD_PROJECT: "psicosaas-3c819"}));
  const remote = {...local, FIRESTORE_EMULATOR_HOST: "10.0.0.1:8080"};
  assert.equal(localLumisEnabled(remote), false);
  const otherApp = {options: {projectId: "demo-other"}};
  await assert.rejects(applySessionBudget(otherApp, {}), /local demo/);
});

const skip = process.env.ENABLE_LUMIS_28_QA !== "true";
let app;
function setup(therapyId) {
  assert.equal(localLumisEnabled(), true);
  assert.equal(process.env.GCLOUD_PROJECT, demo);
  app ||= initializeApp({projectId: demo});
  const ref = getFirestore(app).doc(`therapy_lumis_qa/${therapyId}`);
  const apply = (kind, sessionId, confirmationOrder) =>
    applySessionBudget(app, {therapyId, kind, sessionId, confirmationOrder});
  return {apply, ref, read: async () => (await ref.get()).data()};
}
after(async () => {
  if (app) await deleteApp(app);
});

test("duplicates and reschedules preserve the grant", {skip}, async () => {
  const {apply, ref, read} = setup("qa-duplicate");
  assert.equal(await apply("rescheduled", "session-a"), "unchanged");
  assert.equal(await read(), undefined);
  const confirm = () => apply("confirmed", "session-a", 1);
  const outcomes = await Promise.all([confirm(), confirm()]);
  assert.deepEqual(outcomes.sort(), ["granted", "unchanged"]);
  assert.deepEqual((await read()).configuration, SESSION_BUDGET_V1);
  await ref.update({remainingBudgetMicros: 710_000});
  await apply("rescheduled", "session-a");
  await apply("confirmed", "session-a", 1);
  assert.equal((await read()).remainingBudgetMicros, 710_000);
  assert.equal((await ref.collection("sessions").get()).size, 1);
});

test("renewal replaces the balance per therapy", {skip}, async () => {
  const {apply, read} = setup("qa-renewal");
  const other = setup("qa-other");
  await other.apply("confirmed", "session-z", 1);
  await other.ref.update({remainingBudgetMicros: 10_000});
  await apply("confirmed", "session-a", 2);
  await apply("confirmed", "session-b", 3);
  await apply("confirmed", "session-stale", 1);
  await apply("cancelled", "session-a");
  await assert.rejects(apply("confirmed", "session-a", 4), /Lumis session/);
  await assert.rejects(
      apply("confirmed", "session-conflict", 3), /Lumis confirmation order/,
  );
  assert.equal((await read()).sessionId, "session-b");
  assert.equal((await read()).remainingBudgetMicros, 2_000_000);
  assert.equal((await other.read()).remainingBudgetMicros, 10_000);
});

test("refund and cancellation leave zero under races", {skip}, async () => {
  const {apply, ref, read} = setup("qa-revoked");
  await apply("confirmed", "session-a", 1);
  await ref.update({remainingBudgetMicros: 1});
  await apply("refunded", "session-b");
  assert.equal(await apply("confirmed", "session-b", 2), "revoked");
  assert.equal(await apply("confirmed", "session-b", 2), "unchanged");
  assert.equal((await read()).remainingBudgetMicros, 0);
  assert.equal((await read()).status, "revoked");
  await Promise.all([
    apply("confirmed", "session-c", 3), apply("cancelled", "session-c"),
  ]);
  assert.equal((await read()).sessionId, "session-c");
  assert.equal((await read()).remainingBudgetMicros, 0);
  assert.equal(await apply("refunded", "session-c"), "unchanged");
});

test("direct client access to ledger is denied", {skip}, async () => {
  const {apply} = setup("qa-rules");
  await apply("confirmed", "session-a", 1);
  const identity = "http://127.0.0.1:9099/identitytoolkit.googleapis.com";
  const signup = await fetch(`${identity}/v1/accounts:signUp?key=synthetic`, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({
      email: "lumis-qa@example.test", password: "Synthetic-QA-28!",
      returnSecureToken: true,
    }),
  });
  assert.equal(signup.status, 200);
  const {idToken} = await signup.json();
  const firestore = `http://127.0.0.1:8080/v1/projects/${demo}`;
  const root = firestore +
    "/databases/(default)/documents/therapy_lumis_qa/qa-rules";
  const headers = {
    "Authorization": `Bearer ${idToken}`, "Content-Type": "application/json",
  };
  const usage = firestore + "/databases/(default)/documents/lumis_usage_qa/a";
  for (const url of [root, `${root}/sessions/session-a`, usage]) {
    assert.equal((await fetch(url, {headers})).status, 403);
    const patch = await fetch(url, {method: "PATCH", headers, body: "{}"});
    assert.equal(patch.status, 403);
  }
});
