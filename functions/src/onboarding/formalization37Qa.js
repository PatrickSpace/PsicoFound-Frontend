const {normalizeModality} = require("../matching/modality");
const project = "demo-lurems-followup";

function registerFormalization37Qa() {
  return process.env.FUNCTIONS_EMULATOR === "true" &&
    process.env.GCLOUD_PROJECT === project;
}

function formalization37Enabled(db) {
  return registerFormalization37Qa() && db.projectId === project &&
    process.env.ENABLE_FORMALIZATION_37_QA === "true" &&
    ["127.0.0.1:8080", "127.0.0.1:8189"].includes(
        process.env.FIRESTORE_EMULATOR_HOST) &&
    process.env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
}

async function enrollFormalization37Qa(tx, db, uid, requestId, modalities,
    previousProfessional) {
  if (previousProfessional || !formalization37Enabled(db)) return false;
  const existing = await tx.get(db.collection("therapists")
      .where("uid", "==", uid).limit(1));
  if (!existing.empty) return false;
  const checks = {};
  for (const key of ["identity", "degree", "registration", "license",
    "office", "renipress", "telehealth", "insurance"]) {
    checks[key] = {status: "pending"};
  }
  const modes = modalities.map(normalizeModality);
  const known = modes.every((mode) => ["remoto", "presencial", "hibrido"]
      .includes(mode));
  const office = !known || modes.some((mode) => mode !== "remoto");
  const telehealth = !known || modes.some((mode) => mode !== "presencial");
  tx.create(db.doc(`professional_formalization_37_qa/${requestId}`), {
    synthetic: true, uid, checks, status: "pending", version: 0,
    mayBeNotApplicable: {office: !office, renipress: !office,
      telehealth: !telehealth, insurance: true},
    createdAtMs: Date.now(),
  });
  return true;
}

module.exports = {enrollFormalization37Qa,
  registerFormalization37Qa, formalization37Enabled};
