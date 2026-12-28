import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { accounts } from "./helpers/followup-fixtures.mjs";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall, seedPatient } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { runNotificationSchedule30QA } = require("../functions/src/notifications/inbox30");
const { runClosureExpiry23QA } = require("../functions/src/appointments/closure23Expiry");
const reminderEnabled = process.env.ENABLE_APPOINTMENT_CLOSURE_REMINDERS_23_QA === "true";
const hour = 3_600_000;
const closure = (db, id) => db.doc(`appointment_closure_23_qa/${id}`);
const job = (db, id) => db.doc(`notification_center_30_schedule_qa/closure-23-${id}`);
const inbox = (who, mode) => httpCall(who, "listNotificationCenter30", { mode });
const declare = (id, who = "A") => httpCall(who, "manageAppointmentClosure23", {
  appointmentId: id, mode: "psychologist", action: "declare", expectedVersion: 1,
});
const decide = (id, action) => httpCall("B", "manageAppointmentClosure23", {
  appointmentId: id, mode: "patient", action,
});
const pass = (app, now, simulateFailure = false) =>
  runNotificationSchedule30QA(app, { clock: () => now, simulateFailure });

async function seedCita(db, id, therapyId = "b-active", withPresence = true) {
  const start = Date.now() - (withPresence ? 60_000 : hour);
  const cita = { id, citaId: id, terapiaId: therapyId, pacienteUid: accounts.B.uid,
    terapeutaId: "therapist-a", estado: "confirmada", modalidad: "Remoto", version: 1,
    startAt: adminFirestore.Timestamp.fromMillis(start) };
  const ref = db.doc(`terapias/${therapyId}`);
  await ref.set({ pacienteUid: accounts.B.uid, terapeutaId: "therapist-a", estado: "activo",
    citas: adminFirestore.FieldValue.arrayUnion(cita) }, { merge: true });
  await db.doc(`citas/${id}`).set(cita);
  if (withPresence) {
    await Promise.all([["A", "psychologist"], ["B", "patient"]].map(([who, mode]) =>
      httpCall(who, "manageAppointmentPresence23", {
        appointmentId: id, mode, action: "present", expectedStartAtMs: start,
      })));
  }
}

test("0, 24 and 42 hours use one patient notice and capture per server milestone", { skip: !reminderEnabled }, async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  try {
    const id = "closure-reminder-cadence";
    await seedCita(db, id);
    await assert.rejects(declare(id, "D"), { code: "permission-denied" });
    const [row, replay] = await Promise.all([declare(id), declare(id)]);
    assert.deepEqual(row, replay);
    const start = row.closedAtMs;
    assert.equal((await job(db, id).get()).get("closureDueAtMs"), start);
    assert.equal((await pass(app, start - 1)).outcomes.captured, undefined);
    assert.equal((await pass(app, start, true)).outcomes.infrastructure_error, 1);
    assert.equal((await inbox("B", "patient")).unreadCount, 0);
    const concurrent = await Promise.all([pass(app, start + 60_000), pass(app, start + 60_000)]);
    assert.equal(concurrent.reduce((total, p) => total + (p.outcomes.captured ?? 0), 0), 1);
    for (const offset of [24, 42]) {
      assert.equal((await pass(app, start + offset * hour - 1)).outcomes.captured, undefined);
      assert.equal((await pass(app, start + offset * hour)).outcomes.captured, 1);
      assert.equal((await pass(app, start + offset * hour)).outcomes.captured, undefined);
    }
    const patient = await inbox("B", "patient");
    assert.equal(patient.unreadCount, 3);
    assert.equal((await inbox("C", "patient")).unreadCount, 0);
    assert.equal((await inbox("A", "psychologist")).unreadCount, 0);
    for (const notice of patient.items) {
      assert.equal(notice.title, "Recordatorio de confirmación de sesión");
      assert.equal(notice.priority, "important");
      assert.equal(notice.requiresReview, false);
      assert.equal(notice.actionPath, "/sesiones");
      const path = `notification_center_qa/patient-b/roles/patient/items/${notice.id}/email_captures`;
      const captures = await db.collection(path).get();
      assert.equal(captures.size, 1);
      const capture = captures.docs[0].data();
      assert.deepEqual(Object.keys(capture).sort(), ["body", "link", "occurredAt", "reference", "subject"]);
      assert.equal(capture.subject, "Tienes un recordatorio");
      assert.equal(capture.link, "http://127.0.0.1:5178/sesiones");
    }
    assert.equal((await job(db, id).get()).exists, false);
    assert.ok((await db.collection("therapy_lumis_qa").get()).empty);
  } finally { await adminApps.deleteApp(app); }
});

test("confirmation, dispute, revocation and the exact 48-hour limit stop reminders", { skip: !reminderEnabled }, async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  try {
    await seedCita(db, "reminder-confirm");
    const confirmed = await declare("reminder-confirm");
    await decide("reminder-confirm", "confirm");
    assert.equal((await job(db, "reminder-confirm").get()).exists, false);
    assert.equal((await pass(app, confirmed.closedAtMs + 42 * hour)).outcomes.captured, undefined);

    await seedCita(db, "reminder-expire");
    const overdue = await declare("reminder-expire");
    const lateTick = await pass(app, overdue.closedAtMs + 43 * hour);
    assert.equal(lateTick.outcomes.captured, 1);
    assert.equal((await pass(app, overdue.closedAtMs + 43 * hour)).outcomes.captured, undefined);
    // Latest-only catch-up removed this job. Test the 48h cut on a different pending job.
    await runClosureExpiry23QA(app, { clock: () => overdue.deadlineAtMs });
    assert.equal((await closure(db, "reminder-expire").get()).get("state"), "pending_confirmation");

    await seedCita(db, "reminder-deadline", "b-reminder-deadline");
    const expired = await declare("reminder-deadline");
    assert.equal((await pass(app, expired.deadlineAtMs)).outcomes.suppressed, 1);
    assert.equal((await job(db, "reminder-deadline").get()).exists, false);
    await runClosureExpiry23QA(app, { clock: () => expired.deadlineAtMs });
    assert.equal((await closure(db, "reminder-deadline").get()).get("state"), "pending_confirmation");

    await seedCita(db, "reminder-review", "b-reminder-review", false);
    const review = await declare("reminder-review");
    assert.equal(review.state, "review_required");
    assert.equal((await job(db, "reminder-review").get()).exists, false);

    await seedCita(db, "reminder-dispute", "b-reminder-dispute");
    const disputed = await declare("reminder-dispute");
    await decide("reminder-dispute", "dispute");
    assert.equal((await job(db, "reminder-dispute").get()).exists, false);

    await seedCita(db, "reminder-revoke", "b-reminder-revoke");
    const revoked = await declare("reminder-revoke");
    await db.doc("privacy_17_patients/patient-b/blocked/therapist-a").set({ blocked: true });
    const suppressed = await pass(app, Math.max(revoked.closedAtMs, disputed.closedAtMs) + 24 * hour);
    assert.equal(suppressed.outcomes.suppressed, 1);
    assert.equal((await job(db, "reminder-revoke").get()).exists, false);
    assert.equal((await inbox("B", "patient")).unreadCount, 1);
  } finally { await adminApps.deleteApp(app); }
});

test("with the reminder flag off a valid declaration queues nothing", { skip: reminderEnabled }, async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  try {
    const id = "closure-reminder-off";
    await seedCita(db, id);
    const result = await declare(id);
    assert.equal(result.state, "pending_confirmation");
    assert.equal((await job(db, id).get()).exists, false);
    assert.equal((await inbox("B", "patient")).unreadCount, 0);
  } finally { await adminApps.deleteApp(app); }
});
