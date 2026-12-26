const {getFirestore} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {requirePatientAccess} = require("../accounts/accessPolicy");
const {localLumisEnabled} = require("./sessionBudget");

const {validBudgetSnapshot} = require("./budgetPolicy");

const VERSION = 1;

function projectBalance(balance, {maxLumis = 100,
  validConfiguration = validBudgetSnapshot} = {}) {
  if (!balance) return {version: VERSION, status: "no_grant"};
  const {status, configuration, remainingBudgetMicros} = balance;
  const held = balance.heldBudgetMicros ?? 0;
  if (!validConfiguration(configuration) ||
      !["active", "revoked"].includes(status) ||
      !Number.isSafeInteger(remainingBudgetMicros) ||
      !Number.isSafeInteger(held) || held < 0 ||
      remainingBudgetMicros < held ||
      remainingBudgetMicros > configuration.budgetMicros) {
    return {version: VERSION, status: "unavailable"};
  }
  const remaining = status === "revoked" ? 0 : remainingBudgetMicros - held;
  const basis = BigInt(remaining) * 100n;
  const percent = Number(basis / BigInt(configuration.budgetMicros));
  return {
    version: VERSION,
    status: "available",
    lumis: Number(BigInt(remaining) * BigInt(maxLumis) /
      BigInt(configuration.budgetMicros)),
    percent,
  };
}

async function getPatientLumisBalance(request) {
  if (!localLumisEnabled()) {
    throw new HttpsError("failed-precondition", "Saldo limitado al QA local.");
  }
  await requirePatientAccess(request);
  const {therapyId} = request.data || {};
  if (typeof therapyId !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(therapyId) || /^__.*__$/.test(therapyId)) {
    throw new HttpsError("invalid-argument", "Selecciona una terapia.");
  }
  const db = getFirestore();
  if (db.projectId !== process.env.GCLOUD_PROJECT) {
    throw new HttpsError("failed-precondition", "Saldo no disponible.");
  }
  const {uid} = request.auth;
  return db.runTransaction(async (tx) => {
    const [therapy, profile] = await tx.getAll(
        db.doc(`terapias/${therapyId}`),
        db.doc(`privacy_17_patients/${uid}`),
    );
    const current = therapy.data();
    if (current?.pacienteUid !== uid || current.estado !== "activo" ||
        (profile.exists && profile.data().status !== "active")) {
      throw new HttpsError("permission-denied", "Saldo no disponible.");
    }
    const balance = await tx.get(db.doc(`therapy_lumis_qa/${therapyId}`));
    return projectBalance(balance.data());
  }, {readOnly: true});
}

module.exports = {getPatientLumisBalance, projectBalance};
