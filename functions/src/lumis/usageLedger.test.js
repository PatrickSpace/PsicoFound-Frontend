const assert = require("node:assert/strict");
const {after, test} = require("node:test");
const {initializeApp, deleteApp} = require("firebase-admin/app");
const {FieldValue, getFirestore} = require("firebase-admin/firestore");
const {applySessionBudget, localLumisEnabled} = require("./sessionBudget");
const {SYNTHETIC_TARIFF_V1, usageCost} = require("./usageCost");
const {
  reserveLumisUsage, settleLumisUsage, claimLumisUsage,
  recoverLumisUsage, recoverDueLumisUsage,
} = require("./usageLedger");

const count = (input) => ({input, cachedInput: 0, output: 0, reasoning: 0});
const tariff = SYNTHETIC_TARIFF_V1;
const plan = (inputTokens, maxOutputTokens = 0) =>
  ({provider: "fixture-v1", inputTokens, maxOutputTokens});
const completed = (scope, input) => ({
  outcome: "completed", usage: count(input),
  evidence: {
    provider: "fixture-v1", operationId: scope.operationId,
    receiptId: `receipt-${scope.operationId}`,
  },
});

test("weighted counters count cache and reasoning subsets once", () => {
  const usage = {input: 10, cachedInput: 4, output: 8, reasoning: 3};
  assert.deepEqual(usageCost(usage, tariff), {usage, micros: 81});
  assert.equal(usageCost({...count(3), cachedInput: 3}, tariff).micros, 2);
  assert.equal(usageCost(count(0), tariff).micros, 0);
});

test("counter inconsistencies and integer overflow are rejected", () => {
  for (const bad of [
    count(-1), count(0.5), {...count(1), cachedInput: 2},
    {...count(1), reasoning: 1}, {input: 1},
  ]) {
    assert.throws(() => usageCost(bad, tariff), /Invalid Lumis usage/);
  }
  assert.throws(() => usageCost(count(Number.MAX_SAFE_INTEGER), tariff),
      /accounting range/);
});

test("operation entry point refuses a different project", async () => {
  const other = {options: {projectId: "demo-lumis-different"}};
  await assert.rejects(reserveLumisUsage(other, {}, count(1)), /local demo/);
});

const skip = process.env.ENABLE_LUMIS_28_QA !== "true";
let app;
async function fixture(id) {
  assert.ok(localLumisEnabled());
  assert.equal(process.env.GCLOUD_PROJECT, "demo-lurems-followup");
  app ||= initializeApp({projectId: "demo-lurems-followup"});
  const db = getFirestore(app);
  const uid = `patient-${id}`;
  const therapyId = `therapy-${id}`;
  const sessionId = `session-${id}`;
  await db.doc(`users/${uid}`).set({roles: ["patient"]});
  const therapy = db.doc(`terapias/${therapyId}`);
  await therapy.set({pacienteUid: uid, estado: "activo"});
  const confirm = async (id, confirmationOrder) => {
    await db.doc(`citas/${id}`).set({
      pacienteUid: uid, terapiaId: therapyId,
      estado: "confirmada", paymentStatus: "confirmed",
    });
    return applySessionBudget(app, {
      therapyId, sessionId: id, kind: "confirmed", confirmationOrder,
    });
  };
  await confirm(sessionId, 1);
  const scope = (operationId, session = sessionId) =>
    ({uid, therapyId, sessionId: session, operationId: `${id}-${operationId}`});
  const balance = db.doc(`therapy_lumis_qa/${therapyId}`);
  return {scope, balance, confirm, db, therapy, uid, therapyId, sessionId};
}
after(async () => {
  if (app) await deleteApp(app);
});

test("concurrent holds respect one budget", {skip}, async () => {
  const {scope, balance, db} = await fixture("concurrency");
  const first = scope("a");
  const second = scope("b");
  const results = await Promise.all([first, first, second].map((op) =>
    reserveLumisUsage(app, op, count(700_000))));
  const chargedScope = results[0].status === "reserved" ? first : second;
  assert.equal(results.filter((result) => result.created === true).length, 1);
  assert.equal(results[0].status, results[1].status);
  const firstWon = results[0].status === "reserved";
  assert.equal(firstWon, results[2].status === "insufficient");
  assert.equal((await balance.get()).data().heldBudgetMicros, 1_400_000);
  await assert.rejects(
      reserveLumisUsage(app, chargedScope, count(700_001)), /estimate/,
  );
  const claim = () => claimLumisUsage(app, chargedScope, plan(700_000));
  const claims = await Promise.all([claim(), claim()]);
  assert.equal(claims.filter((item) => item.claimed).length, 1);
  const finish = completed(chargedScope, 950_000);
  const [a, b] = await Promise.all([
    settleLumisUsage(app, chargedScope, finish),
    settleLumisUsage(app, chargedScope, finish),
  ]);
  assert.deepEqual(a, b);
  assert.equal(a.chargedMicros, 1_400_000);
  const auditRef = db.doc(`lumis_usage_qa/${chargedScope.operationId}`);
  const audit = await auditRef.get();
  assert.equal(audit.data().uncoveredMicros, 500_000);
  assert.equal(audit.data().limitExceeded, true);
  assert.equal(audit.data().budgetVersion, 1);
  assert.equal(audit.data().tariff.version, 1);
  assert.equal((await balance.get()).data().remainingBudgetMicros, 600_000);
  assert.equal((await balance.get()).data().heldBudgetMicros, 0);
});

test("failure and out of order events", {skip}, async () => {
  const {scope, balance} = await fixture("retry");
  const op = scope("a");
  const fail = {outcome: "failed"};
  assert.equal((await settleLumisUsage(app, op, fail)).status, "not_reserved");
  await reserveLumisUsage(app, op, count(500_000));
  assert.equal((await settleLumisUsage(app, op, fail)).status, "failed");
  assert.equal((await settleLumisUsage(app, op, fail)).status, "failed");
  await assert.rejects(
      settleLumisUsage(app, op, completed(op, 1)),
      /replay/,
  );
  assert.equal((await balance.get()).data().remainingBudgetMicros, 2_000_000);
  assert.equal((await balance.get()).data().heldBudgetMicros, 0);
});

test("late settlement leaves a fresh grant untouched", {skip}, async () => {
  const {scope, balance, confirm, therapyId, sessionId} = await fixture("late");
  const old = scope("old");
  await reserveLumisUsage(app, old, count(300_000));
  await claimLumisUsage(app, old, plan(300_000));
  await Promise.all([
    applySessionBudget(app, {therapyId, sessionId, kind: "cancelled"}),
    confirm("session-late-next", 2),
  ]);
  const next = scope("next", "session-late-next");
  await reserveLumisUsage(app, next, count(200_000));
  await assert.rejects(
      reserveLumisUsage(app, {...next, operationId: old.operationId}, count(1)),
      /scope/,
  );
  const final = await settleLumisUsage(app, old, completed(old, 100));
  assert.equal(final.status, "closed");
  assert.equal(final.chargedMicros, 0);
  assert.equal((await balance.get()).data().remainingBudgetMicros, 2_000_000);
  assert.equal((await balance.get()).data().heldBudgetMicros, 400_000);
});

test("profile revocation survives reopening", {skip}, async () => {
  const {scope, balance, db, uid} = await fixture("privacy");
  const op = scope("a");
  await reserveLumisUsage(app, op, count(500_000));
  assert.equal((await reserveLumisUsage(app, {
    ...scope("foreign"), uid: "another-patient",
  }, count(1))).status, "unavailable");
  await claimLumisUsage(app, op, plan(500_000));
  const profile = db.doc(`privacy_17_patients/${uid}`);
  await profile.set({status: "suspended"});
  assert.equal((await reserveLumisUsage(app, scope("b"), count(1))).status,
      "unavailable");
  await profile.update({status: "active"});
  const final = await settleLumisUsage(app, op, completed(op, 50));
  assert.equal(final.status, "closed");
  assert.equal(final.chargedMicros, 0);
  assert.equal((await balance.get()).data().remainingBudgetMicros, 2_000_000);
  assert.equal((await balance.get()).data().heldBudgetMicros, 0);
});

test("abandoned reservations expire once", {skip}, async () => {
  const {scope, balance} = await fixture("expire");
  const op = scope("a");
  const start = 1_700_000_000_000;
  const reserve = await reserveLumisUsage(app, op, count(100), start);
  assert.equal(reserve.created, true);
  const due = start + 120_000;
  assert.deepEqual(await recoverDueLumisUsage(app, due - 1), []);
  const batches = await Promise.all([
    recoverDueLumisUsage(app, due), recoverDueLumisUsage(app, due),
  ]);
  assert.ok(batches.flat().some(({status}) => status === "expired"));
  assert.equal((await claimLumisUsage(app, op, plan(100), due)).claimed, false);
  assert.equal((await recoverLumisUsage(app, op, due)).status, "expired");
  assert.equal((await balance.get()).data().heldBudgetMicros, 0);
});

test("timeout keeps the hold until matching evidence", {skip}, async () => {
  const {scope, balance, db} = await fixture("unknown");
  const op = scope("a");
  const start = 1_700_000_000_000;
  await reserveLumisUsage(app, op, count(1_000), start);
  await assert.rejects(claimLumisUsage(app, op, {
    ...plan(20), provider: "unknown",
  }, start), /No enforceable/);
  await assert.rejects(
      claimLumisUsage(app, op, plan(999, 1), start), /exceeds/,
  );
  assert.equal((await claimLumisUsage(app, op, plan(900, 10), start)).claimed,
      true);
  const due = start + 300_000;
  assert.equal((await recoverLumisUsage(app, op, due - 1)).status, "in_flight");
  assert.equal((await recoverLumisUsage(app, op, due)).status,
      "billing_unknown");
  assert.equal((await claimLumisUsage(app, op, plan(10), due)).claimed, false);
  await assert.rejects(settleLumisUsage(app, op, {outcome: "failed"}),
      /evidence/);
  const wrong = completed(scope("different"), 1);
  await assert.rejects(settleLumisUsage(app, op, wrong), /evidence/);
  assert.equal((await balance.get()).data().heldBudgetMicros, 2_000);
  const evidence = completed(op, 50);
  assert.equal((await settleLumisUsage(app, op, evidence)).chargedMicros, 100);
  assert.equal((await settleLumisUsage(app, op, evidence)).chargedMicros, 100);
  assert.equal((await balance.get()).data().remainingBudgetMicros, 1_999_900);
  assert.equal((await balance.get()).data().heldBudgetMicros, 0);
  const audit = await db.doc(`lumis_usage_qa/${op.operationId}`).get();
  assert.equal(audit.data().receipt, evidence.evidence.receiptId);
  assert.ok(audit.data().recoveredAt);
});

test("ambiguous legacy holds are retained", {skip}, async () => {
  const {scope, balance, db} = await fixture("legacy");
  const op = scope("a");
  await reserveLumisUsage(app, op, count(100));
  await db.doc(`lumis_usage_qa/${op.operationId}`).update({
    recoveryAtMs: FieldValue.delete(),
  });
  assert.equal((await recoverLumisUsage(app, op)).status, "billing_unknown");
  assert.equal((await balance.get()).data().heldBudgetMicros, 200);
  const {evidence} = completed(op, 0);
  assert.equal((await settleLumisUsage(app, op, {
    outcome: "failed", evidence,
  })).status, "failed");
  assert.equal((await balance.get()).data().heldBudgetMicros, 0);
});
