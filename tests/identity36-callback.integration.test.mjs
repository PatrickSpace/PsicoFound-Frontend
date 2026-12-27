import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall, seedPatient } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { agendaDate } = require("../functions/src/appointments/schedulePolicy.mjs");
const base = "http://127.0.0.1:5001/demo-lurems-followup/southamerica-east1/";
const enabled = process.env.ENABLE_PATIENT_IDENTITY_36_CALLBACK_QA === "true";
const key = process.env.DIDIT_IDENTITY_36_CALLBACK_QA_SECRET;
const manage = (action, input) => httpCall("B", "managePatientIdentity36", { action, ...input });

function sign(raw, secret = key) {
  return createHmac("sha256", secret).update(raw).digest("hex");
}

function deliver(event, { raw = JSON.stringify(event), signature = sign(raw),
  timestamp = event.timestamp, simpleOnly = false } = {}) {
  return fetch(base + "diditIdentity36CallbackTest", {
    method: "POST",
    headers: { "content-type": "application/json", "x-timestamp": String(timestamp),
      [simpleOnly ? "x-signature-simple" : "x-signature"]: signature },
    body: raw,
  }).then((response) => response.status);
}

async function setup({ age = 18, registry = "match", documentType = "PE_DNI" } = {}) {
  const db = adminFirestore.getFirestore(await seedPatient());
  await db.doc("users/patient-b").update({ identity36NewPatient: true });
  const pending = await manage("start", { consentVersion: "didit-pe-dni-qa-v1", biometricConsent: true });
  const session = db.collection("patient_identity_36_callback_sessions_qa").doc(randomUUID());
  const binding = {
    synthetic: true, uid: "patient-b", reference: pending.reference,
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
    vendor_data: pending.reference, session_id: session.id, status: "Approved", webhook_type: "status.updated",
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
  const read = async () => db.doc("patient_identity_36_qa/patient-b").get();
  return { db, event, pending, read, session };
}

test("Didit callback is guarded, authenticates raw bytes and applies one transition", async () => {
  const { event, pending, read, session } = await setup();
  if (!enabled) {
    assert.equal(await deliver(event), 404);
    assert.equal((await read()).get("status"), "pending");
    return;
  }
  assert.equal((await manage("verify", { reference: pending.reference })).status, "pending");
  assert.equal(await deliver(event, { signature: sign(JSON.stringify(event), "synthetic-wrong-secret") }), 401);
  assert.equal(await deliver(event, { raw: JSON.stringify(event) + " ", signature: sign(JSON.stringify(event)) }), 401);
  assert.equal(await deliver(event, { simpleOnly: true }), 401);
  assert.equal(await deliver(event, { timestamp: event.timestamp - 600 }), 401);
  assert.equal(await deliver(event, { timestamp: event.timestamp + 1 }), 401);
  assert.equal(await deliver({ ...event, timestamp: event.timestamp - 600 }), 401);
  assert.equal(await deliver({ ...event, timestamp: event.timestamp + 600 }), 401);
  assert.equal(await deliver({ ...event, vendor_data: randomUUID() }), 403);
  assert.equal(await deliver({ ...event, workflow_version: 2 }), 403);
  assert.equal(await deliver({ ...event, environment: "live" }), 400);
  assert.equal(await deliver({ ...event, webhook_type: "data.updated" }), 204);
  const before = await read();
  assert.equal(before.get("status"), "pending");
  await before.ref.update({ consentedAtMs: (event.created_at - 2) * 1000 });
  assert.deepEqual(await Promise.all([deliver(event), deliver(event)]), [204, 204]);
  assert.equal((await manage("status")).canContinue, true);
  assert.ok((await httpCall("B", "startProfileChatConversation", {})).sessionId);
  const verified = await read();
  assert.deepEqual(Object.keys(verified.data()).sort(),
    ["consentVersion", "consentedAtMs", "decidedAtMs", "method", "reference", "status"]);
  assert.equal((await session.get()).get("lastEventId"), event.event_id);
  const earlier = { ...event, event_id: randomUUID(), created_at: event.created_at - 1, status: "Declined" };
  assert.equal(await deliver(earlier), 204);
  assert.deepEqual((await read()).updateTime, verified.updateTime);
  const adverse = { ...event, event_id: randomUUID(), status: "Declined",
    decision: { ...event.decision, status: "Declined" } };
  assert.equal(await deliver(adverse), 204);
  assert.equal((await read()).get("status"), "review");
  assert.equal(await deliver({ ...event, event_id: randomUUID() }), 204);
  assert.equal((await manage("status")).canContinue, false);
});

test("callback keeps missing evidence, minors, discrepancies and revoked patients blocked", {
  skip: !enabled,
}, async () => {
  for (const [fixture, patch, status, reason] of [
    [{ age: 17 }, {}, "rejected", "underage"],
    [{ registry: "discrepancy" }, {}, "review"],
    [{ registry: "unavailable" }, {}, "review"],
    [{ documentType: "other-peruvian-card" }, {}, "rejected"],
    [{}, { liveness_checks: [] }, "rejected"],
    [{}, { face_matches: [] }, "rejected"],
    [{}, { decision: null }, "review"],
  ]) {
    const { event, read } = await setup(fixture);
    event.decision = Object.hasOwn(patch, "decision") ? patch.decision : { ...event.decision, ...patch };
    assert.equal(await deliver(event), 204);
    const saved = await read();
    assert.equal(saved.get("status"), status);
    assert.equal(saved.get("reason"), reason);
    assert.equal((await manage("status")).canContinue, false);
  }
  const { db, event, read } = await setup();
  await db.doc("privacy_17_patients/patient-b").set({ status: "disabled" });
  assert.equal(await deliver(event), 403);
  assert.equal((await read()).get("status"), "pending");
});
