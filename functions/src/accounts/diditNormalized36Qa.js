// Internal contract only: it does not authenticate Didit, fetch data, persist
// results, or control access. A future server adapter must do those separately.
const signalKeys = ["uid", "session", "status", "country", "documentType",
  "ageYears", "documentAuthentic", "liveness", "faceMatch", "reniec"];
const contextKeys = ["uid", "session", "consentActive"];
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;

function exactKeys(value, keys) {
  return value !== null && typeof value === "object" &&
    !Array.isArray(value) && Object.keys(value).every((key) =>
    keys.includes(key));
}

function validId(value) {
  return typeof value === "string" && idPattern.test(value);
}

function enabled() {
  return process.env.FUNCTIONS_EMULATOR === "true" &&
    process.env.GCLOUD_PROJECT === "demo-lurems-followup" &&
    process.env.ENABLE_DIDIT_NORMALIZED_36_QA === "true";
}

/** Evaluate already authenticated and server-normalized synthetic signals. */
function assessDiditNormalized36Qa(context, signals) {
  if (!enabled()) return {status: "disabled"};
  const review = () => ({status: "review", reason: "incomplete"});
  if (!exactKeys(context, contextKeys) || !exactKeys(signals, signalKeys) ||
      !validId(context.uid) ||
      !validId(context.session) ||
      !validId(signals.uid) ||
      !validId(signals.session)) return review();
  if (context.uid !== signals.uid || context.session !== signals.session) {
    return {status: "review", reason: "binding_mismatch"};
  }
  if (context.consentActive !== true) {
    return {status: "blocked", reason: "consent_required"};
  }
  if (signals.status === "pending") return {status: "pending"};
  if (signals.status === "unavailable") {
    return {status: "retry", reason: "provider_unavailable"};
  }
  if (signals.status === "declined") {
    return {status: "rejected", reason: "provider_declined"};
  }
  if (signals.status !== "approved") return review();
  if (typeof signals.country !== "string" ||
      typeof signals.documentType !== "string") return review();
  if (signals.country !== "PER" || signals.documentType !== "PE_DNI") {
    return {status: "rejected", reason: "document_not_supported"};
  }
  if (!Number.isSafeInteger(signals.ageYears) || signals.ageYears < 0 ||
      signals.ageYears > 130) return review();
  if (signals.ageYears < 18) {
    return {status: "rejected", reason: "underage"};
  }
  for (const key of ["documentAuthentic", "liveness", "faceMatch", "reniec"]) {
    if (signals[key] === false) {
      return {status: "rejected", reason: "check_failed"};
    }
    if (signals[key] !== true) return review();
  }
  return {status: "verified"};
}

module.exports = {assessDiditNormalized36Qa};
