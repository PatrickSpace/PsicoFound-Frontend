const COLLECTION = "lumis_31_qa_events";
const MAX_OPEN = 128;

function reportingEnabled(db, env = process.env) {
  const project = env.GCLOUD_PROJECT;
  const policyDemo = project === "demo-lurems-31" &&
    env.ENABLE_LUMIS_31_WEB_QA === "true";
  const sharedDemo = project === "demo-lurems-followup" &&
    env.ENABLE_LUMIS_31_SHARED_QA === "true" &&
    env.ENABLE_AI_DRAFT_LUMIS_28_QA === "true";
  return (policyDemo || sharedDemo) && db.projectId === project &&
    env.ENABLE_LUMIS_31_REPORT_QA === "true" &&
    env.ENABLE_LUMIS_28_QA === "true" &&
    env.FUNCTIONS_EMULATOR === "true" &&
    env.FIRESTORE_EMULATOR_HOST === "127.0.0.1:8080" &&
    env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
}

function crisisReportingEnabled(db, env = process.env) {
  return env.ENABLE_LUMIS_31_REPORT_QA === "true" &&
    env.ENABLE_AI_DRAFT_CRISIS_28_QA === "true" &&
    env.ENABLE_AI_DRAFT_LUMIS_28_QA === "true" &&
    env.ENABLE_LUMIS_28_QA === "true" &&
    env.FUNCTIONS_EMULATOR === "true" &&
    env.GCLOUD_PROJECT === "demo-lurems-followup" &&
    env.FIRESTORE_EMULATOR_HOST === "127.0.0.1:8080" &&
    env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099" &&
    db.projectId === "demo-lurems-followup";
}

function limaDate(nowMs) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(nowMs);
}

function reportRef(db, id) {
  return db.collection(COLLECTION).doc(id);
}

function usageRow(date, state, reservedPenMicros, finalUsage = null,
    crisis = null) {
  const counts = finalUsage?.actualUsage || {};
  return {
    kind: "usage", synthetic: true, schemaVersion: 2, date, state,
    model: null, crisis, reservedPenMicros,
    observedPenMicros: finalUsage?.actualMicros ?? null,
    patientDebitPenMicros: finalUsage?.chargedMicros ?? null,
    input: counts.input ?? null, cached: counts.cachedInput ?? null,
    output: counts.output ?? null, reasoning: counts.reasoning ?? null,
  };
}

function wholeLumis(balance, micros) {
  const {lumis, budgetMicros} = balance.configuration;
  return Number(BigInt(micros) * BigInt(lumis) / BigInt(budgetMicros));
}

function movement(tx, db, date, kind, lumis) {
  if (lumis <= 0) return;
  tx.create(db.collection(COLLECTION).doc(), {
    kind: "movement", synthetic: true, schemaVersion: 2, date,
    pool: "regular", movement: kind, lumis,
  });
}

function grantMovement(tx, db, configuration, nowMs) {
  movement(tx, db, limaDate(nowMs), "granted", configuration.lumis);
}

function retireGrant(tx, db, balance, kind, nowMs) {
  if (!reportingEnabled(db) || !balance?.reportHolds) return;
  const date = limaDate(nowMs);
  movement(tx, db, date, kind,
      wholeLumis(balance, balance.remainingBudgetMicros));
  for (const [id, status] of Object.entries(balance.reportHolds)) {
    const state = status === "reserved" ? "error" : "uncertain";
    tx.set(reportRef(db, id), usageRow(date, state, 0));
  }
}

function reportReservation(tx, db, balance, update, cost, nowMs, crisis) {
  if (crisis) {
    if (!crisisReportingEnabled(db)) return null;
    const ref = db.collection(COLLECTION).doc();
    tx.create(ref, usageRow(limaDate(nowMs), "reserved", cost, null, true));
    return ref.id;
  }
  if (!reportingEnabled(db) || !balance.reportHolds) return null;
  if (Object.keys(balance.reportHolds).length >= MAX_OPEN) {
    throw new Error("Too many open Lumis operations in this QA grant.");
  }
  const ref = db.collection(COLLECTION).doc();
  tx.create(ref, usageRow(limaDate(nowMs), "reserved", cost));
  update.reportHolds = {...balance.reportHolds, [ref.id]: "reserved"};
  return ref.id;
}

function reportTransition(tx, refs, balance, operation, next, nowMs) {
  const id = operation.reportId;
  if (!id) return;
  if (operation.crisis === true) {
    if (!crisisReportingEnabled(refs.db) || next.status === "in_flight") return;
    const state = next.status === "billing_unknown" ? "uncertain" :
      next.outcome === "completed" ? "settled" : "error";
    const held = state === "uncertain" ? operation.heldMicros : 0;
    tx.set(reportRef(refs.db, id), usageRow(
        limaDate(nowMs), state, held, state === "settled" ? next : null, true,
    ));
    return;
  }
  if (!reportingEnabled(refs.db)) return;
  const tracked = Object.hasOwn(balance?.reportHolds || {}, id);
  const date = limaDate(nowMs);
  let row;
  if (next.status === "in_flight") {
    // Already shown as reserved. The private map distinguishes dispatch.
    if (!tracked) throw new Error("Missing Lumis report hold.");
  } else if (next.status === "billing_unknown") {
    row = usageRow(date, "uncertain", tracked ? operation.heldMicros : 0);
  } else if (next.outcome === "completed") {
    // A verified late cost is still provider spend even with zero debit.
    row = usageRow(date, "settled", 0, next);
  } else {
    row = usageRow(date, "error", 0);
  }
  if (row) tx.set(reportRef(refs.db, id), row);
  if (!tracked) return;
  const holds = {...balance.reportHolds};
  if (["in_flight", "billing_unknown"].includes(next.status)) {
    holds[id] = next.status;
  } else {
    delete holds[id];
  }
  tx.update(refs.balance, {reportHolds: holds});
  if (!next.chargedMicros) return;
  const used = balance.configuration.budgetMicros -
    balance.remainingBudgetMicros;
  const count = wholeLumis(balance, used + next.chargedMicros) -
    wholeLumis(balance, used);
  movement(tx, refs.db, date, "used", count);
}

module.exports = {
  reportingEnabled, grantMovement, retireGrant,
  reportReservation, reportTransition,
};
