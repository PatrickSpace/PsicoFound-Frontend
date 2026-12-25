const {getFirestore} = require("firebase-admin/firestore");

const {SESSION_BUDGET_V1, readBudgetForGrant} = require("./budgetPolicy");
const {
  reportingEnabled, grantMovement, retireGrant,
} = require("./reportProjection");

function localLumisEnabled(env = process.env) {
  return env.ENABLE_LUMIS_28_QA === "true" &&
    env.FUNCTIONS_EMULATOR === "true" &&
    /^demo-[a-z0-9-]+$/.test(env.GCLOUD_PROJECT || "") &&
    /^127\.0\.0\.1:[0-9]+$/.test(env.FIRESTORE_EMULATOR_HOST || "") &&
    /^127\.0\.0\.1:[0-9]+$/.test(env.FIREBASE_AUTH_EMULATOR_HOST || "");
}

function validId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value) &&
    !/^__.*__$/.test(value);
}

// Internal QA entry point. The caller must supply the stable session ID and
// confirmation order from a trusted source, never from a client or slot date.
async function applySessionBudget(app, event) {
  const projectId = app?.options?.projectId;
  if (!localLumisEnabled() || projectId !== process.env.GCLOUD_PROJECT) {
    throw new Error("Lumis requires the local demo emulators.");
  }
  const {therapyId, sessionId, kind, confirmationOrder} = event;
  if (!validId(therapyId) || !validId(sessionId) ||
      !["confirmed", "rescheduled", "cancelled", "refunded"].includes(kind) ||
      (kind === "confirmed" && (!Number.isSafeInteger(confirmationOrder) ||
        confirmationOrder <= 0))) {
    throw new TypeError("Invalid Lumis session event.");
  }
  if (kind === "rescheduled") return "unchanged";

  const db = getFirestore(app);
  return db.runTransaction((tx) => writeSessionBudget(tx, db, event));
}

// Only called inside a server transaction that verified the session event.
// The balance document serializes confirmation order across paid sessions.
async function syncSessionBudgetQA(tx, db, therapyId, sessionId, kind) {
  if (!localLumisEnabled() || db.projectId !== process.env.GCLOUD_PROJECT) {
    return;
  }
  if (!validId(therapyId) || !validId(sessionId)) return;
  await writeSessionBudget(tx, db, {therapyId, sessionId, kind}, true);
}

async function writeSessionBudget(tx, db, event, useTransactionOrder = false) {
  const {therapyId, sessionId, kind} = event;
  const balance = db.doc(`therapy_lumis_qa/${therapyId}`);
  const session = balance.collection("sessions").doc(sessionId);
  const [balanceSnapshot, sessionSnapshot] =
    await tx.getAll(balance, session);
  const current = balanceSnapshot.data();
  const prior = sessionSnapshot.data();
  if (useTransactionOrder && !prior && kind !== "confirmed") {
    return "unchanged";
  }
  const confirmationOrder = useTransactionOrder ?
    prior?.confirmationOrder || (current?.confirmationOrder || 0) + 1 :
    event.confirmationOrder;
  if (kind !== "confirmed") {
    if (prior?.revokedBy) return "unchanged";
    tx.set(session, {...prior, revokedBy: kind});
    if (current?.sessionId === sessionId) {
      retireGrant(tx, db, current, "voided", Date.now());
      tx.update(balance, {
        remainingBudgetMicros: 0, heldBudgetMicros: 0, status: "revoked",
        ...(current.reportHolds ? {reportHolds: {}} : {}),
      });
    }
    return "revoked";
  }

  if (prior?.confirmationOrder) {
    if (prior.confirmationOrder !== confirmationOrder) {
      throw new Error("Conflicting Lumis session confirmation.");
    }
    return "unchanged";
  }
  if (current?.confirmationOrder === confirmationOrder) {
    throw new Error("Conflicting Lumis confirmation order.");
  }
  const newest = !current || confirmationOrder > current.confirmationOrder;
  if (!newest) {
    tx.set(session, {...prior, confirmationOrder});
    return "unchanged";
  }
  const configuration = await readBudgetForGrant(tx, db);
  const nowMs = Date.now();
  retireGrant(tx, db, current, "expired", nowMs);
  const reporting = !prior?.revokedBy && reportingEnabled(db);
  if (reporting) grantMovement(tx, db, configuration, nowMs);
  tx.set(session, {...prior, confirmationOrder, configuration});
  tx.set(balance, {
    sessionId,
    confirmationOrder,
    configuration,
    heldBudgetMicros: 0,
    ...(reporting ? {reportHolds: {}} : {}),
    remainingBudgetMicros: prior?.revokedBy ?
      0 : configuration.budgetMicros,
    status: prior?.revokedBy ? "revoked" : "active",
  });
  return prior?.revokedBy ? "revoked" : "granted";
}

module.exports = {
  applySessionBudget, localLumisEnabled, SESSION_BUDGET_V1, syncSessionBudgetQA,
  validId,
};
