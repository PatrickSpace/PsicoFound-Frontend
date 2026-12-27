import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall, seedPatient } from "./helpers/patient-http.mjs";
import { bindDiditFixture, deliver, sign } from "./helpers/didit36-fixtures.mjs";

const enabled = process.env.ENABLE_PATIENT_IDENTITY_36_CALLBACK_QA === "true";
const manage = (action, input) => httpCall("B", "managePatientIdentity36", { action, ...input });

async function setup(options) {
  const db = adminFirestore.getFirestore(await seedPatient());
  await db.doc("users/patient-b").update({ identity36NewPatient: true });
  const pending = await manage("start", { consentVersion: "didit-pe-dni-qa-v1", biometricConsent: true });
  const { event, session, binding } = await bindDiditFixture(db, pending.reference, options);
  const read = async () => db.doc("patient_identity_36_qa/patient-b").get();
  return { db, event, pending, read, session, binding };
}

test("Didit callback is guarded, authenticates raw bytes and applies one transition", async () => {
  const { event, pending, read, session, binding } = await setup();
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
  assert.deepEqual((await session.get()).data(), {
    ...binding, lastEventId: event.event_id, lastEventAt: event.created_at,
  });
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
