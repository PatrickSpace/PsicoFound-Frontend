const {HttpsError} = require("firebase-functions/v2/https");

const SESSION_BUDGET_V1 = Object.freeze({
  version: 1,
  currency: "PEN",
  lumis: 100,
  budgetMicros: 2_000_000,
});
const MAX_BUDGET_MICROS = SESSION_BUDGET_V1.budgetMicros;
const MICROS_PER_MINOR = 10_000;
const MAX_MINOR = Math.floor(Number.MAX_SAFE_INTEGER / MICROS_PER_MINOR);
const ADMIN_SOURCE = "admin31";

function positive(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function validBudgetSnapshot(snapshot) {
  if (!positive(snapshot?.version) || snapshot.currency !== "PEN" ||
      snapshot.lumis !== 100 || !positive(snapshot.budgetMicros) ||
      snapshot.budgetMicros > MAX_BUDGET_MICROS) return false;
  if (snapshot.source === ADMIN_SOURCE) {
    return snapshot.budgetMicros % MICROS_PER_MINOR === 0;
  }
  return snapshot.source === undefined &&
    snapshot.version === SESSION_BUDGET_V1.version &&
    snapshot.budgetMicros === SESSION_BUDGET_V1.budgetMicros;
}

// Called only inside transactions already gated to local Lumis emulators.
async function readBudgetForGrant(tx, db, env = process.env) {
  if (env.ENABLE_LUMIS_31_WEB_QA !== "true") return SESSION_BUDGET_V1;
  const invalid = () => new HttpsError(
      "failed-precondition", "La política de Lumis de QA no está disponible.",
  );
  if (env.GCLOUD_PROJECT !== "demo-lurems-31" ||
      db.projectId !== "demo-lurems-31") throw invalid();

  const ref = db.doc("lumis_31_demo/current");
  const {version} = (await tx.get(ref)).data() || {};
  if (!positive(version)) throw invalid();
  const policy = (await tx.get(ref.collection("versions")
      .doc(String(version)))).data();
  if (!policy || policy.version !== version || policy.currency !== "PEN" ||
      policy.lumis !== 100 || policy.freeCrisisLumis !== 50 ||
      !positive(policy.penMinor) || policy.penMinor > MAX_MINOR ||
      policy.penMinor * MICROS_PER_MINOR > MAX_BUDGET_MICROS) {
    throw invalid();
  }
  return {
    source: ADMIN_SOURCE, version, currency: "PEN", lumis: 100,
    budgetMicros: policy.penMinor * MICROS_PER_MINOR,
  };
}

module.exports = {
  SESSION_BUDGET_V1, readBudgetForGrant, validBudgetSnapshot,
};
