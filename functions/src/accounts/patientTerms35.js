const {createHash} = require("node:crypto");
const {FieldValue, getFirestore} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {requirePatientAccess} = require("./accessPolicy");

const project = "demo-lurems-followup";
const policyPath = "patient_terms_35_qa_policy/current";
const heading = "Términos simulados del paciente";
const introduction =
  "Solo para pruebas con datos ficticios. Este texto no es contractual.";
const documents = new Map([
  ["qa-v1", {revision: "qa-v1",
    text: "El historial y las citas contratadas siguen disponibles."}],
  ["qa-v1-editorial", {revision: "qa-v1",
    text: "Tus citas contratadas y tu historial siguen disponibles."}],
  ["qa-v2", {revision: "qa-v2",
    text: "En esta simulación debes revisar los cambios antes de reservar."}],
]);

function registerPatientTerms35() {
  return process.env.FUNCTIONS_EMULATOR === "true" &&
    process.env.GCLOUD_PROJECT === project;
}

function isEnabled(db) {
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
  return registerPatientTerms35() && db.projectId === project &&
    process.env.ENABLE_PATIENT_TERMS_35_QA === "true" &&
    ["127.0.0.1:8080", "127.0.0.1:8189"].includes(firestoreHost) &&
    process.env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
}

async function readTerms(db, uid, read) {
  const policy = await read(db.doc(policyPath));
  const version = policy.get("version");
  const definition = documents.get(version);
  if (!definition) {
    throw new HttpsError("failed-precondition",
        "No hay términos de prueba disponibles.");
  }
  const content = [heading, introduction, definition.text].join("\n\n");
  const digest = createHash("sha256").update(content, "utf8").digest("hex");
  const receiptPath = `patient_terms_35_qa_receipts/${uid}/revisions`;
  const history = db.collection(receiptPath);
  const ref = history.doc(definition.revision);
  const receipt = (await read(ref)).data();
  return {document: {version, content, digest}, ref, receipt};
}

async function requirePatientTerms35(db, uid, tx) {
  if (!isEnabled(db)) return;
  const read = (ref) => tx ? tx.get(ref) : ref.get();
  const {receipt} = await readTerms(db, uid, read);
  if (!receipt) {
    throw new HttpsError("failed-precondition",
        "Revisa los términos de prueba para continuar.",
        {reason: "patient_terms_35_required"});
  }
}

async function managePatientTerms35(request) {
  const db = getFirestore();
  if (!isEnabled(db)) {
    throw new HttpsError("failed-precondition",
        "Los términos de prueba están desactivados.",
        {reason: "patient_terms_35_disabled"});
  }
  await requirePatientAccess(request);
  const uid = request.auth.uid;
  const {action, version, digest, accepted} = request.data || {};
  if (action === "check") {
    return db.runTransaction(async (tx) => {
      const {receipt, ref} = await readTerms(db, uid, (ref) => tx.get(ref));
      const history = receipt ? null : await tx.get(ref.parent.limit(1));
      const requiresRenewal = history?.empty === false;
      return {accepted: Boolean(receipt), requiresRenewal};
    }, {readOnly: true});
  }
  if (action === "status") {
    return db.runTransaction(async (tx) => {
      const read = (ref) => tx.get(ref);
      const {document, ref, receipt} = await readTerms(db, uid, read);
      const history = await tx.get(ref.parent.orderBy("acceptedAt", "desc"));
      const receipts = history.docs.map((snapshot) => {
        const {version, content, digest, acceptedAt} = snapshot.data();
        return {version, content, digest,
          acceptedAt: acceptedAt.toDate().toISOString()};
      });
      return {document, accepted: Boolean(receipt), receipts};
    }, {readOnly: true});
  }

  if (action !== "accept" || accepted !== true) {
    throw new HttpsError("invalid-argument",
        "Confirma que aceptas los términos de prueba.");
  }
  await db.runTransaction(async (tx) => {
    const read = (ref) => tx.get(ref);
    const {document, ref, receipt} = await readTerms(db, uid, read);
    if (version !== document.version || digest !== document.digest) {
      throw new HttpsError("aborted",
          "Los términos cambiaron. Revisa la versión vigente.");
    }
    if (!receipt) {
      tx.create(ref, {...document, actorUid: uid,
        acceptedAt: FieldValue.serverTimestamp()});
    }
  });
  return {status: "accepted"};
}

module.exports = {
  registerPatientTerms35, requirePatientTerms35, managePatientTerms35,
};
