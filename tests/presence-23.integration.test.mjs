import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { accounts, password, projectId } from "./helpers/followup-fixtures.mjs";
import { adminApps, adminAuth, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall, seedPatient } from "./helpers/patient-http.mjs";
import { syntheticCommercial } from "./helpers/pilot-policy.mjs";

const require = createRequire(import.meta.url);
const { manageAppointmentPresence23 } = require("../functions/src/appointments/presence23");
const { validateCommercialPolicy } = require("../functions/src/payments/commercialPolicy");
const enabled = process.env.ENABLE_APPOINTMENT_PRESENCE_23_QA === "true";
const grace = 15 * 60_000;
const call = (id, mode, who, start) =>
  httpCall(who, "manageAppointmentPresence23", { appointmentId: id, mode,
    action: start === undefined ? "status" : "present",
    ...(start === undefined ? {} : { expectedStartAtMs: start }),
  });
const denied = promise => assert.rejects(promise, { code: "permission-denied" });

async function credential(app, who) {
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  const response = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: accounts[who].uid + "@example.test", password, returnSecureToken: true }),
  });
  assert.equal(response.status, 200);
  const { idToken } = await response.json();
  const token = await adminAuth.getAuth(app).verifyIdToken(idToken);
  return { auth: { uid: token.uid, token }, idToken };
}

async function seedCita(db, id, start, modalidad) {
  const batch = db.batch();
  batch.create(db.doc("citas/" + id), { terapiaId: "b-active", pacienteUid: accounts.B.uid,
    terapeutaId: "therapist-a", modalidad, estado: "confirmada", paymentStatus: "confirmed",
    startAt: adminFirestore.Timestamp.fromMillis(start), paymentOperationId: id });
  batch.create(db.doc("payment_operations/" + id), { appointmentId: id, patientUid: accounts.B.uid,
    therapistId: "therapist-a", terapiaId: "b-active", status: "confirmed" });
  batch.create(db.doc("professional_obligations/" + id), { appointmentId: id, therapistId: "therapist-a",
    status: "pending", pendingMinor: 500, paidMinor: 0, currency: "PEN",
    policy: validateCommercialPolicy(syntheticCommercial) });
  await batch.commit();
}

const adminContext = (id, who = "review-admin") =>
  httpCall(who, "getPaymentOperationContext", { operationId: id });
const windowRef = (db, id, start) => db.doc(`appointment_presence_23_qa/${id}/windows/${start}`);

test("presence accepts linked roles in both modalities without completing or settling a session", { skip: !enabled },
  async () => {
    const app = await seedPatient();
    const db = adminFirestore.getFirestore(app);
    const open = Date.now() - 60_000;
    const old = Date.now() - 20 * 60_000;
    try {
      await seedCita(db, "presence-online", open, "Online");
      await seedCita(db, "presence-in-person", old, "Presencial");
      await seedCita(db, "presence-no-signals", old, "Remoto");
      await seedCita(db, "presence-future", Date.now() + 60_000, "Remoto");
      await denied(call("presence-online", "patient", "C", open));
      await denied(call("presence-online", "psychologist", "D", open));
      await denied(call("presence-online", "admin", "review-admin", open));
      await denied(adminContext("presence-online", "A"));
      await assert.rejects(call("presence-online", "patient", "B", open - 1), { code: "aborted" });
      const future = (await db.doc("citas/presence-future").get()).get("startAt").toMillis();
      await assert.rejects(call("presence-future", "patient", "B", future), { code: "failed-precondition" });
      await assert.rejects(call("presence-in-person", "patient", "B", old), { code: "failed-precondition" });
      await assert.rejects(httpCall("B", "manageAppointmentPresence23", {
        appointmentId: "presence-online", action: "present", mode: "patient",
        expectedStartAtMs: open, recordedAtMs: open, gps: "client",
      }), { code: "invalid-argument" });

      const [first, duplicate] = await Promise.all([
        call("presence-online", "patient", "B", open),
        call("presence-online", "patient", "B", open),
        call("presence-online", "psychologist", "A", open),
      ]);
      assert.equal(first.recordedAtMs, duplicate.recordedAtMs);
      const active = await call("presence-online", "psychologist", "A");
      assert.equal(active.state, "both_present");
      assert.equal(active.settlementBlocked, true);
      assert.deepEqual((await adminContext("presence-online")).presence,
        { state: "both_present", reason: null, settlementBlocked: true });

      const patient = await credential(app, "B");
      const professional = await credential(app, "A");
      const exact = (identity, mode, id, now) => manageAppointmentPresence23({
        auth: identity.auth, data: { appointmentId: id, mode, action: "present", expectedStartAtMs: old },
      }, { now: () => now });
      await assert.rejects(exact(patient, "patient", "presence-in-person", old - 1), { code: "failed-precondition" });
      assert.equal((await exact(patient, "patient", "presence-in-person", old)).recordedAtMs, old);
      await assert.rejects(exact(professional, "psychologist", "presence-in-person", old + grace + 1),
        { code: "failed-precondition" });
      assert.deepEqual((await adminContext("presence-in-person")).presence,
        { state: "review_required", reason: "one_sided_evidence", settlementBlocked: true });
      assert.equal((await exact(professional, "psychologist", "presence-in-person", old + grace)).state, "both_present");
      assert.equal((await exact(patient, "patient", "presence-in-person", old + grace + 1)).recordedAtMs, old);

      assert.equal((await adminContext("presence-no-signals")).presence.reason, "no_presence_evidence");
      assert.equal((await windowRef(db, "presence-no-signals", old).get()).exists, false);
      const corrupt = windowRef(db, "presence-in-person", old);
      await corrupt.update({ "patient.recordedAt": adminFirestore.Timestamp.fromMillis(old - 1) });
      assert.equal((await call("presence-in-person", "patient", "B")).reason, "conflicting_evidence");
      assert.equal((await adminContext("presence-in-person")).presence.reason, "conflicting_evidence");

      const url = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/${windowRef(db, "presence-online", open).path}`;
      const headers = { authorization: "Bearer " + patient.idToken, "Content-Type": "application/json" };
      assert.equal((await fetch(url, { headers })).status, 403);
      assert.equal((await fetch(url, { method: "PATCH", headers, body: '{"fields":{}}' })).status, 403);

      for (const operationId of ["presence-online", "presence-in-person", "presence-no-signals"]) {
        await assert.rejects(httpCall("review-admin", "recordProfessionalTransfer", {
          operationId, transferReference: "blocked-" + operationId, amountMinor: 200, currency: "PEN",
        }), error => error.code === "failed-precondition" && /Liquidación QA/.test(error.message));
        const appointment = (await db.doc("citas/" + operationId).get()).data();
        assert.equal(appointment.estado, "confirmada");
        assert.equal(appointment.attendedAt, undefined);
        assert.equal(appointment.paymentStatus, "confirmed");
        assert.equal((await db.doc("professional_obligations/" + operationId).get()).get("pendingMinor"), 500);
      }
      for (const collection of ["professional_transfers", "therapy_lumis_qa", "notification_center_qa"]) {
        assert.ok((await db.collection(collection).get()).empty);
      }
    } finally { await adminApps.deleteApp(app); }
  });

test("flag off leaves the old payment context and rejects presence without writing a record", { skip: enabled },
  async () => {
    const app = await seedPatient();
    const db = adminFirestore.getFirestore(app);
    try {
      const start = Date.now() - 1000;
      await seedCita(db, "presence-off", start, "Online");
      await assert.rejects(call("presence-off", "patient", "B", start), { code: "failed-precondition" });
      assert.equal((await adminContext("presence-off")).presence, undefined);
      assert.equal((await windowRef(db, "presence-off", start).get()).exists, false);
    } finally { await adminApps.deleteApp(app); }
  });
