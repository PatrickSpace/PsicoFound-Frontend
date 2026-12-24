const {HttpsError} = require("firebase-functions/v2/https");

function localPrivacyEnabled(env = process.env) {
  return env.ENABLE_PRIVACY_17_QA === "true" &&
    env.FUNCTIONS_EMULATOR === "true" &&
    /^demo-[a-z0-9-]+$/.test(env.GCLOUD_PROJECT || "") &&
    /^127\.0\.0\.1:[0-9]+$/.test(env.FIRESTORE_EMULATOR_HOST || "") &&
    /^127\.0\.0\.1:[0-9]+$/.test(env.FIREBASE_AUTH_EMULATOR_HOST || "");
}

async function privacyEnabled(db, reader) {
  if (!localPrivacyEnabled()) return false;
  const ref = db.doc("runtime_controls/privacy_17");
  const snapshot = reader ? await reader.get(ref) : await ref.get();
  return snapshot.data()?.enabled === true;
}

function blockRef(db, uid, therapistId) {
  return db.doc(`privacy_17_patients/${uid}/blocked/${therapistId}`);
}

async function enforcePrivacyBooking(db, tx, patientUid, therapistId) {
  if (!await privacyEnabled(db, tx)) return;
  const [patient, therapist, block] = await tx.getAll(
      db.doc(`privacy_17_patients/${patientUid}`),
      db.doc(`privacy_17_professionals/${therapistId}`),
      blockRef(db, patientUid, therapistId),
  );
  if (patient.exists && patient.data().status !== "active" ||
      therapist.exists && therapist.data().status !== "active" ||
      block.data()?.blocked === true) {
    throw new HttpsError("failed-precondition", "Reserva no disponible.");
  }
}

module.exports = {
  localPrivacyEnabled, privacyEnabled, blockRef,
  enforcePrivacyBooking,
};
