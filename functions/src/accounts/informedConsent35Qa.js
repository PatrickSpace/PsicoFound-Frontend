const {createHash} = require("node:crypto");
const {HttpsError} = require("firebase-functions/v2/https");
const text = "DOCUMENTO SINTÉTICO DE PRUEBA. " +
  "No es un consentimiento clínico ni legal. " +
  "Confirmación ficticia de la información de atención para el profesional " +
  "y la modalidad indicados en esta prueba. " +
  "No utilice esta pantalla con pacientes reales.";
const documents = Object.freeze({"informed-consent-qa-v1": text,
  "informed-consent-qa-v2": text + " Versión 2."});
function enabled(env = process.env) {
  return env.ENABLE_INFORMED_CONSENT_35_QA === "true" &&
    env.FUNCTIONS_EMULATOR === "true" &&
    env.GCLOUD_PROJECT === "demo-lurems-followup" &&
    ["127.0.0.1:8080", "127.0.0.1:8189"]
        .includes(env.FIRESTORE_EMULATOR_HOST) &&
    env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
}
function identity(uid, therapistId, modality, version) {
  if (![uid, therapistId, modality].every((value) =>
    typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value)) ||
      !Object.hasOwn(documents, version)) {
    throw new HttpsError("invalid-argument", "Contexto de prueba inválido.");
  }
  return createHash("sha256").update(JSON.stringify([
    uid, therapistId, modality, version,
  ])).digest("hex");
}
module.exports = {documents, enabled, identity};

const {getFirestore, FieldValue} = require("firebase-admin/firestore");
const {requirePatientAccess} = require("./accessPolicy");
function register() {
  return process.env.FUNCTIONS_EMULATOR === "true" &&
    process.env.GCLOUD_PROJECT === "demo-lurems-followup";
}
async function state(tx, db, uid, therapistId, modality) {
  if (db.projectId !== "demo-lurems-followup") {
    throw new HttpsError("failed-precondition", "Solo pruebas locales.");
  }
  const policy = await tx.get(db.doc("informed_consent_35_qa_policy/current"));
  const version = policy.get("version");
  const id = identity(uid, therapistId, modality, version);
  const ref = db.doc(`informed_consent_35_qa_receipts/${id}`);
  const receipt = await tx.get(ref);
  const content = documents[version];
  const digest = createHash("sha256").update(content).digest("hex");
  return {ref, receipt, version, content, digest};
}
async function requireInformedConsent35Qa(tx, db, uid, therapistId, modality) {
  if (!enabled()) return;
  const result = await state(tx, db, uid, therapistId, modality);
  if (!result.receipt.exists ||
      result.receipt.get("digest") !== result.digest) {
    throw new HttpsError("failed-precondition",
        "Revisa el consentimiento de prueba.",
        {reason: "informed_consent_35_required"});
  }
}
async function manageInformedConsent35Qa(request) {
  if (!enabled()) {
    throw new HttpsError("failed-precondition", "Solo pruebas locales.");
  }
  await requirePatientAccess(request);
  const {action, slotId, version, digest, accepted} = request.data || {};
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(slotId || "") ||
      !["status", "accept"].includes(action) ||
      Object.keys(request.data).some((key) =>
        !["action", "slotId", "version", "digest", "accepted"].includes(key))) {
    throw new HttpsError("invalid-argument", "Solicitud inválida.");
  }
  const db = getFirestore();
  return db.runTransaction(async (tx) => {
    const slotDoc = await tx.get(db.doc(`therapist_availability/${slotId}`));
    const slot = slotDoc.data();
    if (!slot || slot.status !== "available") {
      throw new HttpsError("failed-precondition", "Horario no disponible.");
    }
    const uid = request.auth.uid;
    const result = await state(tx, db, uid, slot.therapistId, slot.modality);
    if (action === "accept") {
      if (accepted !== true || version !== result.version ||
          digest !== result.digest) {
        throw new HttpsError("aborted", "Revisa el documento vigente.");
      }
      if (!result.receipt.exists) {
        tx.create(result.ref, {uid, therapistId: slot.therapistId,
          modality: slot.modality, version, digest,
          acceptedAt: FieldValue.serverTimestamp()});
      }
    }
    return {therapistId: slot.therapistId, modality: slot.modality,
      version: result.version, content: result.content,
      digest: result.digest,
      accepted: result.receipt.exists || action === "accept"};
  });
}
module.exports = {documents, enabled, identity, register,
  requireInformedConsent35Qa, manageInformedConsent35Qa};
