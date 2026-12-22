/* eslint-disable max-len */
const {FieldValue} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");

const MAX_ACTIVE_THERAPIES = 3;

function readStartNewTherapyIntent(value, therapyId, mode = "patient") {
  if (value !== undefined && typeof value !== "boolean") {
    throw new HttpsError("invalid-argument", "La intención de iniciar una terapia no es válida.");
  }
  if (value === true && (therapyId || mode !== "patient")) {
    throw new HttpsError("invalid-argument", "Elige si quieres iniciar una terapia nueva o continuar una existente.");
  }
  return value === true;
}

function activeTherapiesQuery(db, patientUid, limit = MAX_ACTIVE_THERAPIES) {
  return db.collection("terapias").where("pacienteUid", "==", patientUid)
      .where("estado", "==", "activo").limit(limit);
}

function assertActiveTherapyCapacity(activeSnapshot) {
  if (activeSnapshot.docs.length >= MAX_ACTIVE_THERAPIES) {
    throw new HttpsError("failed-precondition",
        "Ya tienes 3 terapias activas. No puedes iniciar otra por ahora.",
        {reason: "active-therapy-limit", limit: MAX_ACTIVE_THERAPIES});
  }
}

// All active-therapy additions read/write the same per-patient document,
// even if the respective appointment, therapist and therapy are different.
// The canonical therapy documents, not a persisted counter, remain the source of truth.
async function readActiveTherapyGuard(tx, db, patientUid) {
  const ref = db.doc(`active_therapy_capacity/${patientUid}`);
  await tx.get(ref);
  return ref;
}

function markActiveTherapyAddition(tx, ref) {
  if (ref) tx.set(ref, {updatedAt: FieldValue.serverTimestamp()});
}

module.exports = {MAX_ACTIVE_THERAPIES, readStartNewTherapyIntent, activeTherapiesQuery,
  assertActiveTherapyCapacity, readActiveTherapyGuard, markActiveTherapyAddition};
