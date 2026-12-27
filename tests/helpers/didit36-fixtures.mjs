import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { agendaDate } = require("../../functions/src/appointments/schedulePolicy.mjs");
const base = "http://127.0.0.1:5001/demo-lurems-followup/southamerica-east1/";

export function sign(raw, secret = process.env.DIDIT_IDENTITY_36_CALLBACK_QA_SECRET) {
  return createHmac("sha256", secret).update(raw).digest("hex");
}

export function deliver(event, { raw = JSON.stringify(event), signature = sign(raw),
  timestamp = event.timestamp, simpleOnly = false } = {}) {
  return fetch(base + "diditIdentity36CallbackTest", {
    method: "POST",
    headers: { "content-type": "application/json", "x-timestamp": String(timestamp),
      [simpleOnly ? "x-signature-simple" : "x-signature"]: signature },
    body: raw,
  }).then((response) => response.status);
}

export async function bindDiditFixture(db, reference, {
  age = 18, registry = "match", documentType = "PE_DNI",
} = {}) {
  assert.equal(process.env.GCLOUD_PROJECT, "demo-lurems-followup");
  assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^127\.0\.0\.1:(8080|8189)$/);
  const session = db.collection("patient_identity_36_callback_sessions_qa").doc(randomUUID());
  const binding = {
    synthetic: true, uid: "patient-b", reference,
    applicationId: randomUUID(), workflowId: randomUUID(), workflowVersion: 1,
    documentNode: "dni", livenessNode: "live", faceMatchNode: "face", documentType, registry,
  };
  await session.set(binding);
  const timestamp = Math.floor(Date.now() / 1000);
  const day = agendaDate(new Date(timestamp * 1000));
  const dob = String(Number(day.slice(0, 4)) - age) + day.slice(4);
  const event = {
    timestamp, created_at: timestamp, environment: "sandbox", event_id: randomUUID(),
    application_id: binding.applicationId, workflow_id: binding.workflowId, workflow_version: 1,
    vendor_data: reference, session_id: session.id, status: "Approved", webhook_type: "status.updated",
    decision: {
      session_id: session.id, workflow_id: binding.workflowId, status: "Approved",
      id_verifications: [{
        node_id: "dni", status: "Approved", document_type: "Identity Card", issuing_state: "PER",
        verification_method: "document", date_of_birth: dob, document_number: "SAMPLE-NOT-PERSISTED",
      }],
      liveness_checks: [{ node_id: "live", status: "Approved" }],
      face_matches: [{ node_id: "face", status: "Approved", selfie: "SAMPLE-NOT-PERSISTED" }],
    },
  };
  return { event, session, binding };
}
