const {createHmac, timingSafeEqual} = require("node:crypto");
const {getFirestore} = require("firebase-admin/firestore");
const {ageOnDate} = require("./accessPolicy");
const {agendaDate} = require("../appointments/schedulePolicy.mjs");
const {identity36CallbackEnabled, identity36Enabled,
  requireActiveIdentityProfile, callbackMethod, consentVersion, resultRef} =
  require("./patientIdentity36");

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const terminal = new Set(["Approved", "Declined", "In Review"]);

function authenticate(request, secret, now) {
  const body = request.rawBody;
  const signature = request.get("x-signature") || "";
  const timestamp = request.get("x-timestamp") || "";
  if (!Buffer.isBuffer(body) || body.length > 64 * 1024 ||
      !/^[a-f0-9]{64}$/i.test(signature) || !/^\d{10}$/.test(timestamp) ||
      Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 300) return null;

  // Didit X-Signature covers the original bytes, not a reserialized body.
  const expected = createHmac("sha256", secret).update(body).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return null;
  try {
    const event = JSON.parse(body.toString("utf8"));
    return event?.timestamp === Number(timestamp) ? event : null;
  } catch {
    return null;
  }
}

function approvedNode(items, nodeId) {
  return typeof nodeId === "string" && nodeId.length > 0 &&
    Array.isArray(items) && items.length === 1 &&
    items[0]?.node_id === nodeId && items[0]?.status === "Approved" ?
    items[0] : null;
}

function determineOutcome(event, binding) {
  if (event.status === "Declined") return {status: "rejected"};
  const decision = event.decision;
  const document = approvedNode(decision?.id_verifications,
      binding.documentNode);
  if (!document || binding.documentType !== "PE_DNI" ||
      document.document_type !== "Identity Card" ||
      document.issuing_state !== "PER" ||
      document.verification_method !== "document") return {status: "rejected"};

  const age = ageOnDate(document.date_of_birth,
      agendaDate(new Date(event.created_at * 1000)));
  if (age === null) return {status: "review"};
  if (age < 18) return {status: "rejected", reason: "underage"};
  if (!approvedNode(decision?.liveness_checks, binding.livenessNode) ||
      !approvedNode(decision?.face_matches, binding.faceMatchNode)) {
    return {status: "rejected"};
  }
  // Internal fixture for the independent, authorized DNI registry check.
  if (binding.registry === "discrepancy") {
    return {status: "review", reviewBasis: "dni_discrepancy"};
  }
  if (event.status !== "Approved" || binding.registry !== "match") {
    return {status: "review"};
  }
  return {status: "verified"};
}

async function applyEvent(db, event, now) {
  return db.runTransaction(async (tx) => {
    const session = db.collection("patient_identity_36_callback_sessions_qa")
        .doc(event.session_id);
    const binding = (await tx.get(session)).data();
    if (binding?.synthetic !== true ||
        !/^[\w-]{1,128}$/.test(binding.uid || "") ||
        event.vendor_data !== binding.reference ||
        event.application_id !== binding.applicationId ||
        event.workflow_id !== binding.workflowId ||
        event.workflow_version !== binding.workflowVersion) return false;

    const result = resultRef(db, binding.uid);
    const [saved, account, privacy] = await tx.getAll(
        result, db.doc(`users/${binding.uid}`),
        db.doc(`privacy_17_patients/${binding.uid}`));
    requireActiveIdentityProfile(account.data(), privacy);
    const current = saved.data();
    if (current?.method !== callbackMethod ||
        current.reference !== binding.reference ||
        current.consentVersion !== consentVersion ||
        !Number.isSafeInteger(current.consentedAtMs) ||
        event.created_at < Math.floor(current.consentedAtMs / 1000)) {
      return false;
    }
    if (event.event_id === binding.lastEventId ||
        event.created_at < (binding.lastEventAt || 0)) return true;

    if (current.status !== "pending" && current.status !== "verified") {
      return true;
    }
    // Missing or conflicting decision details cannot grant access.
    const decision = event.decision;
    const resultMatches = decision?.session_id === event.session_id &&
      decision.workflow_id === binding.workflowId &&
      decision.status === event.status;
    const outcome = resultMatches ?
      determineOutcome(event, binding) : {status: "review"};
    if (current.status === "verified" && outcome.status !== "verified") {
      tx.update(result, {status: "review", decidedAtMs: now});
    } else if (current.status === "pending") {
      tx.update(result, {...outcome, decidedAtMs: now});
    }
    tx.update(session, {lastEventId: event.event_id,
      lastEventAt: event.created_at});
    return true;
  });
}

async function handle(request, response) {
  const db = getFirestore();
  const secret = process.env.DIDIT_IDENTITY_36_CALLBACK_QA_SECRET || "";
  if (!identity36CallbackEnabled() || !identity36Enabled(db) ||
      !/^synthetic-[\w-]{20,100}$/.test(secret)) {
    return response.sendStatus(404);
  }
  if (request.method !== "POST") return response.sendStatus(405);
  const now = Date.now();
  const event = authenticate(request, secret, now);
  if (!event) return response.sendStatus(401);
  if (event.environment !== "sandbox" ||
      typeof event.event_id !== "string" || !uuid.test(event.event_id) ||
      typeof event.session_id !== "string" || !uuid.test(event.session_id) ||
      !Number.isSafeInteger(event.created_at) ||
      event.created_at <= 0 || event.created_at > event.timestamp) {
    return response.sendStatus(400);
  }
  if (event.webhook_type !== "status.updated" || !terminal.has(event.status)) {
    return response.sendStatus(204);
  }
  try {
    return response.sendStatus(await applyEvent(db, event, now) ? 204 : 403);
  } catch (error) {
    return response.sendStatus(error.code === "permission-denied" ? 403 : 503);
  }
}

module.exports = {handle};
