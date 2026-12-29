const {randomUUID} = require("node:crypto");
const {getAuth} = require("firebase-admin/auth");
const {getFirestore} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {ageOnDate, requirePatientRole, requireVerifiedEmail} =
  require("./accessPolicy");
const {agendaDate} = require("../appointments/schedulePolicy.mjs");

const project = "demo-lurems-followup";
const consentVersion = "didit-pe-dni-qa-v1";
const resultRef = (db, uid) => db.doc(`patient_identity_36_qa/${uid}`);

function registerIdentity36() {
  return process.env.FUNCTIONS_EMULATOR === "true" &&
    process.env.GCLOUD_PROJECT === project;
}

function identity36Enabled(db) {
  return registerIdentity36() && db.projectId === project &&
    process.env.ENABLE_PATIENT_IDENTITY_36_QA === "true" &&
    ["127.0.0.1:8080", "127.0.0.1:8189"].includes(
        process.env.FIRESTORE_EMULATOR_HOST,
    ) && process.env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
}

function identity36CallbackEnabled() {
  return registerIdentity36() &&
    process.env.ENABLE_PATIENT_IDENTITY_36_CALLBACK_QA === "true";
}

const callbackMethod = "didit_callback_mock";
const strictCallbackEnabled = () => identity36CallbackEnabled() &&
  process.env.ENABLE_DIDIT_NORMALIZED_36_QA === "true";
const strictCallbackMethod = "didit_callback_v3_mock";
const verificationMethod = () => strictCallbackEnabled() ?
  strictCallbackMethod : identity36CallbackEnabled() ?
    callbackMethod : "didit_mock";

function requireActiveIdentityProfile(user, privacy) {
  requirePatientRole(user);
  if (user.patientOnboardingStatus !== "complete" ||
      (user.accountStatus && user.accountStatus !== "active") ||
      (privacy.exists && privacy.get("status") !== "active")) {
    throw new HttpsError("permission-denied", "Perfil no disponible.");
  }
}

function required() {
  return new HttpsError("failed-precondition",
      "Completa la verificación de identidad del paciente.",
      {reason: "patient_identity_required"});
}

async function identityRequired(uid, profile) {
  const cutoff = Number(process.env.PATIENT_IDENTITY_36_QA_CUTOVER_MS);
  if (!Number.isSafeInteger(cutoff) || cutoff < 1) {
    throw new HttpsError("failed-precondition", "Falta el corte de QA.");
  }
  const account = await getAuth().getUser(uid);
  const created = Date.parse(account.metadata.creationTime);
  if (!Number.isFinite(created)) throw required();
  return created >= cutoff || profile?.identity36NewPatient === true;
}

async function requirePatientIdentity36(db, uid, tx) {
  if (!identity36Enabled(db)) return;
  const read = (ref) => tx ? tx.get(ref) : ref.get();
  const snapshot = await read(db.doc(`users/${uid}`));
  if (!await identityRequired(uid, snapshot.data())) return;
  const result = (await read(resultRef(db, uid))).data();
  if (result?.status !== "verified" || result.method !== verificationMethod() ||
      result.consentVersion !== consentVersion) throw required();
}

// A fixture is populated only by the emulator test runner. The callable
// never accepts identity signals, dates, images, or provider credentials.
function diditMockOutcome(data, today) {
  if (data?.synthetic !== true || data.registry === "unavailable") {
    throw new HttpsError("failed-precondition",
        "Cotejo simulado no disponible.");
  }
  const age = ageOnDate(data.birthDate, today);
  if (data.documentType !== "PE_DNI" || data.authentic !== true ||
      data.liveness !== true || data.faceMatch !== true ||
      age === null) return {status: "rejected"};
  if (age < 18) return {status: "rejected", reason: "underage"};
  if (data.registry === "discrepancy") {
    return {status: "review", reviewBasis: "dni_discrepancy"};
  }
  return {status: data.registry === "match" ? "verified" : "rejected"};
}

function patientView(saved) {
  if (!saved) return {status: "pending", consentVersion};
  const {status, method, reference, reason, consentedAtMs, decidedAtMs} = saved;
  const fields = {status, method, reference,
    consentVersion: saved.consentVersion, reason, consentedAtMs, decidedAtMs};
  return Object.fromEntries(Object.entries(fields)
      .filter(([, value]) => value !== undefined));
}

async function managePatientIdentity36(request) {
  const db = getFirestore();
  if (!identity36Enabled(db)) {
    throw new HttpsError("failed-precondition",
        "Verificación solo en QA local.", {reason: "identity36_disabled"});
  }
  if (!request.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  requireVerifiedEmail(request.auth);
  const {uid} = request.auth;
  const data = request.data || {};
  const {action} = data;
  const fields = {status: [], start: ["consentVersion", "biometricConsent"],
    verify: ["reference"], revoke: ["reference"]};
  if (typeof action !== "string" || !Object.hasOwn(fields, action) ||
      Object.keys(data).some((key) => key !== "action" &&
        !fields[action].includes(key)) ||
      (action === "start" && (data.biometricConsent !== true ||
        data.consentVersion !== consentVersion)) ||
      (["verify", "revoke"].includes(action) &&
        typeof data.reference !== "string")) {
    throw new HttpsError("invalid-argument", "Revisa la solicitud de QA.");
  }
  return db.runTransaction(async (tx) => {
    const [account, privacy] = await tx.getAll(db.doc(`users/${uid}`),
        db.doc(`privacy_17_patients/${uid}`));
    const user = account.data();
    requireActiveIdentityProfile(user, privacy);
    const ref = resultRef(db, uid);
    const saved = (await tx.get(ref)).data();
    if (action === "status") {
      const needsVerification = await identityRequired(uid, user);
      return {...patientView(saved),
        required: needsVerification,
        awaitingCallback: identity36CallbackEnabled() &&
          saved?.method === verificationMethod() && saved.status === "pending",
        canContinue: !needsVerification || (saved?.status === "verified" &&
          saved.method === verificationMethod() &&
          saved.consentVersion === consentVersion)};
    }
    if (action === "start") {
      if (saved) return patientView(saved);
      const pending = {status: "pending", method: verificationMethod(),
        reference: randomUUID(), consentVersion, consentedAtMs: Date.now()};
      tx.create(ref, pending);
      return pending;
    }
    if (!saved || data.reference !== saved.reference ||
        saved.consentVersion !== consentVersion) throw required();
    if (action === "revoke") {
      if (saved.status === "revoked") return patientView(saved);
      const revoked = {...saved, status: "revoked", decidedAtMs: Date.now()};
      tx.set(ref, revoked);
      return patientView(revoked);
    }
    if (saved.status !== "pending" || identity36CallbackEnabled()) {
      return patientView(saved);
    }
    if (saved.method !== verificationMethod()) throw required();
    const fixtures = db.collection("patient_identity_36_fixtures_qa");
    const fixture = await tx.get(fixtures
        .doc(uid));
    const now = Date.now();
    const outcome = diditMockOutcome(fixture.data(), agendaDate(new Date(now)));
    const result = {...saved, ...outcome, decidedAtMs: now};
    tx.set(ref, result);
    return patientView(result);
  });
}

module.exports = {registerIdentity36, identity36Enabled,
  identity36CallbackEnabled, callbackMethod, strictCallbackEnabled,
  strictCallbackMethod, consentVersion, resultRef,
  requireActiveIdentityProfile,
  requirePatientIdentity36, managePatientIdentity36};
