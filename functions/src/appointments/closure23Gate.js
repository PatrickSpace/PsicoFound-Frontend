const {HttpsError} = require("firebase-functions/v2/https");

const project = "demo-lurems-followup";
const closureCollection = "appointment_closure_23_qa";
const lockCollection = "therapy_closure_23_qa";

function localPresence23Enabled(env = process.env) {
  return env.ENABLE_APPOINTMENT_PRESENCE_23_QA === "true" &&
    env.FUNCTIONS_EMULATOR === "true" && env.GCLOUD_PROJECT === project &&
    ["127.0.0.1:8080", "127.0.0.1:8189"]
        .includes(env.FIRESTORE_EMULATOR_HOST) &&
    env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
}

function localClosure23Enabled() {
  return process.env.ENABLE_APPOINTMENT_CLOSURE_23_QA === "true" &&
    localPresence23Enabled();
}

function localClosureExpiry23Enabled() {
  return process.env.ENABLE_APPOINTMENT_CLOSURE_EXPIRY_23_QA === "true" &&
    localClosure23Enabled();
}

async function hasClosureBookingHold(db, read, therapyId) {
  if (!localClosure23Enabled() || db.projectId !== project || !therapyId) {
    return false;
  }
  const lock = await read(db.doc(`${lockCollection}/${therapyId}`));
  if (lock.exists) return true;
  const closures = await read(db.collection(closureCollection)
      .where("therapyId", "==", therapyId));
  return closures.docs.some((doc) => {
    const row = doc.data();
    return row.state === "eligible" && row.reason === "window_expired" &&
      row.patientDecision?.action !== "confirm";
  });
}

async function assertClosureBookingAllowed(db, read, therapyId) {
  if (await hasClosureBookingHold(db, read, therapyId)) {
    throw new HttpsError("failed-precondition",
        "Hay una cita en cierre o revisión en esta terapia.",
        {reason: "appointment_closure_pending"});
  }
}

module.exports = {project, closureCollection, lockCollection,
  localPresence23Enabled, localClosure23Enabled, assertClosureBookingAllowed,
  hasClosureBookingHold, localClosureExpiry23Enabled};
