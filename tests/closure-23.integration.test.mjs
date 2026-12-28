import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { accounts, password } from "./helpers/followup-fixtures.mjs";
import { adminApps, adminAuth, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall, seedPatient, seedSlots, reserve } from "./helpers/patient-http.mjs";
import { syntheticCommercial } from "./helpers/pilot-policy.mjs";

const require = createRequire(import.meta.url);
const { manageAppointmentPresence23 } = require("../functions/src/appointments/presence23");
const { manageAppointmentClosure23 } = require("../functions/src/appointments/closure23");
const { runClosureExpiry23QA } = require("../functions/src/appointments/closure23Expiry");
const { validateCommercialPolicy } = require("../functions/src/payments/commercialPolicy");
const { createCheckout, applyProviderPayment } = require("../functions/src/payments/paymentAutomation");
const enabled = process.env.ENABLE_APPOINTMENT_CLOSURE_23_QA === "true";
const expiryEnabled = process.env.ENABLE_APPOINTMENT_CLOSURE_EXPIRY_23_QA === "true";
const Timestamp = adminFirestore.Timestamp;
const hours48 = 48 * 60 * 60_000;

const call = (who, appointmentId, mode, action, expectedVersion) =>
  httpCall(who, "manageAppointmentClosure23", {
    appointmentId, mode, action, ...(action === "declare" ? { expectedVersion } : {}),
  });
const denied = promise => assert.rejects(promise, { code: "permission-denied" });
const blocked = promise => assert.rejects(promise, { code: "failed-precondition", details: { reason: "appointment_closure_pending" } });
const closure = (db, id) => db.doc(`appointment_closure_23_qa/${id}`);
const adminFields = ({ allowedActions, ...projection }) => projection;
const context = id => httpCall("review-admin", "getPaymentOperationContext", { operationId: id });
const quote = (therapistId = "therapist-a", therapyId = "") =>
  httpCall("B", "getBookingQuote", { therapistId, ...(therapyId ? { therapyId } : {}) });

async function identity(app, who) {
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  const response = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `${accounts[who].uid}@example.test`, password, returnSecureToken: true }),
  });
  assert.equal(response.status, 200);
  const { idToken } = await response.json();
  const token = await adminAuth.getAuth(app).verifyIdToken(idToken);
  return { uid: token.uid, token };
}

async function seedCita(db, id, start, { therapyId = "b-active", therapistId = "therapist-a" } = {}) {
  const appointment = {
    id, citaId: id, terapiaId: therapyId, pacienteUid: accounts.B.uid,
    terapeutaId: therapistId, estado: "confirmada", modalidad: "Remoto",
    startAt: Timestamp.fromMillis(start), paymentOperationId: id, version: 1,
  };
  const financial = {
    appointmentId: id, therapyId, patientUid: accounts.B.uid, therapistId,
    reconciliation: "manual", expiresAt: Timestamp.fromMillis(Date.now() + 3_600_000),
    rateSnapshot: { commercialPolicy: validateCommercialPolicy(syntheticCommercial) },
  };
  const tx = db.batch();
  tx.set(db.doc(`citas/${id}`), appointment);
  tx.update(db.doc(`terapias/${therapyId}`), { citas: adminFirestore.FieldValue.arrayUnion(appointment) });
  tx.set(db.doc(`payment_operations/${id}`), { ...financial, status: "confirmed" });
  tx.set(db.doc(`payment_operations/${id}-pending`), { ...financial, status: "pending" });
  await tx.commit();
}

async function presence(user, id, mode, start) {
  return manageAppointmentPresence23({ auth: user, data: {
    appointmentId: id, mode, action: "present", expectedStartAtMs: start,
  } }, { now: () => start + 1 });
}

function at(auth, appointmentId, mode, action, instant) {
  return manageAppointmentClosure23({ auth, data: {
    appointmentId, mode, action, ...(action === "declare" ? { expectedVersion: 1 } : {}),
  } }, { clock: () => instant });
}

async function verifyHeldPayment(db) {
  const operationId = "live-closure-pending";
  const payment = db.doc(`payment_operations/${operationId}`);
  await payment.update({ reconciliation: "automatic", amountMinor: 500,
    currency: "PEN", providerAccountId: "123", providerMode: "test" });
  await db.doc("citas/live-closure").update({ availabilitySlotId: "closure-booked-slot" });
  await db.doc("therapist_availability/closure-booked-slot").set({
    status: "booked", bookedBy: accounts.B.uid, appointmentId: "live-closure",
  });
  const config = { collectorId: "123", mode: "test" };
  await blocked(createCheckout(db, accounts.B.uid, operationId, config, {
    createPreference() { assert.fail("The held therapy must never reach the provider"); },
  }));
  const approved = {
    id: 787023, external_reference: operationId, collector_id: 123, live_mode: false,
    transaction_amount: 5, currency_id: "PEN", status: "approved",
    date_approved: new Date().toISOString(), transaction_amount_refunded: 0,
  };
  assert.deepEqual(await applyProviderPayment(db, approved, config), { exception: "appointment_closure_pending" });
  assert.equal((await payment.get()).get("status"), "pending");
}

test("declared closure holds only its therapy and patient confirmation releases eligibility", { skip: !enabled }, async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  try {
    const start = Date.now() - 60_000;
    const patient = await identity(app, "B");
    const professional = await identity(app, "A");
    await seedCita(db, "live-closure", start);
    await seedSlots(db);
    await presence(patient, "live-closure", "patient", start);
    await presence(professional, "live-closure", "psychologist", start);
    assert.equal((await call("B", "live-closure", "patient", "status")).state, "not_declared");
    assert.equal((await db.doc("citas/live-closure").get()).get("estado"), "confirmada");
    await denied(call("B", "live-closure", "patient", "declare", 1));
    await denied(call("C", "live-closure", "patient", "dispute"));
    await denied(call("D", "live-closure", "psychologist", "declare", 1));
    await denied(call("review-admin", "live-closure", "admin", "status"));
    await denied(call("A", "live-closure", "psychologist", "confirm"));
    await assert.rejects(call("A", "live-closure", "psychologist", "declare", 0), { code: "failed-precondition" });
    await assert.rejects(httpCall("A", "changeAppointmentStatus", {
      citaId: "live-closure", status: "realizada", mode: "psychologist", requestId: "legacy-close",
    }), { code: "failed-precondition" });
    const opened = await Promise.all([1, 1].map(version => call("A", "live-closure", "psychologist", "declare", version)));
    assert.deepEqual(opened[0], opened[1]);
    const [pending] = opened;
    assert.equal(pending.state, "pending_confirmation");
    assert.equal(pending.deadlineAtMs - pending.closedAtMs, hours48);
    assert.deepEqual((await context("live-closure")).closure, adminFields(pending));
    await blocked(quote());
    await blocked(quote("therapist-a", "b-active"));
    await blocked(httpCall("B", "reserveAppointment", {
      mode: "patient", terapiaId: "b-active", terapeutaId: "therapist-a",
      availabilitySlotId: "review-ten", quoteId: "stale-quote", requestId: "blocked-reservation",
    }));
    await blocked(httpCall("B", "markPaymentSubmitted", { operationId: "live-closure-pending" }));
    await verifyHeldPayment(db);

    await db.doc("terapias/b-independent").set({
      pacienteUid: accounts.B.uid, terapeutaId: "therapist-d", estado: "activo", citas: [],
    });
    await db.doc("therapists/therapist-d").update({ paymentRateId: "review-rate", paymentRateSelectionVersion: 1 });
    await seedCita(db, "independent", start, { therapyId: "b-independent", therapistId: "therapist-d" });
    assert.ok((await quote("therapist-d", "b-independent")).quoteId);
    assert.equal((await httpCall("B", "markPaymentSubmitted", { operationId: "independent-pending" })).status, "submitted");

    const confirmed = await Promise.all([1, 2].map(() => call("B", "live-closure", "patient", "confirm")));
    assert.deepEqual(confirmed[0], confirmed[1]);
    assert.equal(confirmed[0].reason, "patient_confirmed");
    assert.equal(confirmed[0].settlementEligible, true);
    assert.equal((await context("live-closure")).closure.settlementEligible, true);
    assert.ok((await quote("therapist-a", "b-active")).quoteId);
    const closed = (await db.doc("citas/live-closure").get()).data();
    assert.equal(closed.estado, "realizada");
    assert.equal(closed.attendedAt, undefined);
    assert.equal(closed.completedAt.toMillis(), pending.closedAtMs);
    assert.equal((await db.doc("payment_operations/live-closure-pending").get()).get("status"), "pending");
    await db.doc("professional_obligations/live-closure").set({
      appointmentId: "live-closure", status: "pending", therapistId: "therapist-a",
      paidMinor: 0, pendingMinor: 500, currency: "PEN",
      policy: validateCommercialPolicy(syntheticCommercial),
    });
    await assert.rejects(httpCall("review-admin", "recordProfessionalTransfer", {
      operationId: "live-closure", transferReference: "closure-test-transfer",
      amountMinor: 500, currency: "PEN",
    }), error => error.code === "failed-precondition" && /Liquidación QA/.test(error.message));
    assert.ok((await db.collection("professional_transfers").get()).empty);
    assert.ok((await db.collection("therapy_lumis_qa").get()).empty);
  } finally { await adminApps.deleteApp(app); }
});

test("exact 48h boundary, insufficient evidence, dispute and concurrent decisions", { skip: !enabled }, async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  try {
    const patient = await identity(app, "B");
    const professional = await identity(app, "A");
    const source = Date.now() - 4 * 86_400_000;
    const closed = source + 60 * 60_000;
    const limit = closed + hours48;
    for (const [id, therapyId] of [["expires", "b-active"], ["disputed", "b-disputed"], ["weak", "b-weak"]]) {
      if (therapyId !== "b-active") {
        await db.doc(`terapias/${therapyId}`).set({
          pacienteUid: accounts.B.uid, terapeutaId: "therapist-a", estado: "activo", citas: [],
        });
      }
      await seedCita(db, id, source, { therapyId });
      await assert.rejects(at(professional, id, "psychologist", "declare", source - 1), { code: "failed-precondition" });
      await presence(professional, id, "psychologist", source);
      if (id !== "weak") await presence(patient, id, "patient", source);
      await at(professional, id, "psychologist", "declare", closed);
    }
    const lastMoment = await at(patient, "expires", "patient", "status", limit - 1);
    assert.equal(lastMoment.state, "pending_confirmation");
    assert.deepEqual(lastMoment.allowedActions, ["confirm", "dispute"]);
    const expired = await at(professional, "expires", "psychologist", "status", limit);
    assert.equal(expired.state, "pending_confirmation");
    await blocked(quote("therapist-a", "b-active"));
    const late = await at(patient, "expires", "patient", "confirm", limit + 1);
    assert.equal(late.state, "eligible");
    assert.equal(late.reason, "patient_confirmed");
    assert.deepEqual(await at(patient, "expires", "patient", "confirm", limit + 2), late);

    const dispute = await at(patient, "disputed", "patient", "dispute", limit - 1);
    assert.equal(dispute.reason, "patient_dispute");
    assert.deepEqual(dispute.allowedActions, []);
    assert.deepEqual(await at(patient, "disputed", "patient", "confirm", limit - 1), dispute);
    assert.deepEqual(await at(professional, "disputed", "psychologist", "status", limit + 1), dispute);
    assert.equal((await context("disputed")).closure.settlementEligible, false);
    await blocked(quote("therapist-a", "b-disputed"));

    const weak = await at(patient, "weak", "patient", "confirm", limit - 1);
    assert.equal(weak.reason, "one_sided_evidence");
    assert.equal((await at(patient, "weak", "patient", "status", limit + 1)).state, "review_required");
    assert.equal((await db.doc("citas/weak").get()).get("estado"), "confirmada");

    const review = (await context("weak")).closure;
    assert.deepEqual(review, adminFields(weak));
    const caller = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "patient-b@example.test", password, returnSecureToken: true }),
    });
    const { idToken } = await caller.json();
    const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
    assert.match(firestoreHost, /^127\.0\.0\.1:(8080|8189)$/);
    assert.equal((await fetch(`http://${firestoreHost}/v1/projects/demo-lurems-followup/databases/(default)/documents/${closure(db, "weak").path}`, {
      headers: { authorization: "Bearer " + idToken },
    })).status, 403);
  } finally { await adminApps.deleteApp(app); }
});

test("closure flag off leaves quotes and Admin context unchanged", { skip: enabled }, async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  try {
    await seedCita(db, "disabled-closure", Date.now() - 60_000);
    await db.doc("therapy_closure_23_qa/b-active").set({ appointmentId: "disabled-closure" });
    await assert.rejects(call("A", "disabled-closure", "psychologist", "declare", 1), { code: "failed-precondition" });
    assert.equal((await context("disabled-closure")).closure, undefined);
    assert.ok((await quote("therapist-a", "b-active")).quoteId);
    assert.equal((await closure(db, "disabled-closure").get()).exists, false);
  } finally { await adminApps.deleteApp(app); }
});

async function pendingClosure(db, actors, id, closedAt, therapyId = "b-active") {
  const start = closedAt - 3_600_000;
  if (therapyId !== "b-active") {
    await db.doc(`terapias/${therapyId}`).set({
      pacienteUid: accounts.B.uid, terapeutaId: "therapist-a", estado: "activo", citas: [],
    });
  }
  await seedCita(db, id, start, { therapyId });
  await presence(actors.professional, id, "psychologist", start);
  await presence(actors.patient, id, "patient", start);
  const row = await at(actors.professional, id, "psychologist", "declare", closedAt);
  assert.equal(row.state, "pending_confirmation");
  return { ...row, start };
}

test("local runner keeps a due reservation blocked until patient confirmation", { skip: !enabled || !expiryEnabled }, async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  try {
    const actors = { patient: await identity(app, "B"), professional: await identity(app, "A") };
    const row = await pendingClosure(db, actors, "runner-due", Date.now() - hours48 - 60_000);
    await seedSlots(db);
    await blocked(quote("therapist-a", "b-active"));
    await blocked(httpCall("B", "reserveAppointment", {
      mode: "patient", terapiaId: "b-active", terapeutaId: "therapist-a",
      availabilitySlotId: "review-ten", quoteId: "stale-quote", requestId: "runner-blocked",
    }));
    const early = await runClosureExpiry23QA(app, { clock: () => row.deadlineAtMs - 1 });
    assert.equal(early.attempted, 0);
    assert.equal((await closure(db, "runner-due").get()).get("state"), "pending_confirmation");

    const cli = fileURLToPath(new URL("../functions/scripts/appointment-23-expiry.js", import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [cli, "--once"], { timeout: 25_000 });
    const report = JSON.parse(stdout);
    assert.equal(report.outcomes.eligible, 0);
    assert.equal(report.outcomes.skipped, 1);
    assert.equal((await db.doc("citas/runner-due").get()).get("estado"), "confirmada");
    assert.equal((await context("runner-due")).closure.settlementEligible, false);
    await blocked(quote("therapist-a", "b-active"));
    const confirmed = await at(actors.patient, "runner-due", "patient", "confirm", row.deadlineAtMs + 1);
    assert.equal(confirmed.state, "eligible");
    assert.equal((await db.doc("citas/runner-due").get()).get("version"), 2);
    assert.ok((await reserve("review-ten", "runner-reservation")).appointmentId);
    assert.ok((await db.collection("professional_transfers").get()).empty);
    assert.ok((await db.collection("therapy_lumis_qa").get()).empty);
  } finally { await adminApps.deleteApp(app); }
});

test("legacy expiry remains held without changing the historical record", { skip: !enabled }, async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  try {
    const actors = { patient: await identity(app, "B"), professional: await identity(app, "A") };
    const row = await pendingClosure(db, actors, "legacy-expired", Date.now() - hours48 - 60_000);
    const ref = closure(db, "legacy-expired");
    await ref.update({ state: "eligible", reason: "window_expired", patientDecision: null });
    await db.doc("therapy_closure_23_qa/b-active").delete();
    await blocked(quote("therapist-a", "b-active"));
    const status = await at(actors.patient, "legacy-expired", "patient", "status", row.deadlineAtMs + 1);
    assert.equal(status.state, "review_required");
    assert.equal(status.settlementEligible, false);
    assert.equal((await ref.get()).get("reason"), "window_expired");
  } finally { await adminApps.deleteApp(app); }
});

test("bounded expiry batches retain insufficient evidence, disputes and races", { skip: !enabled || !expiryEnabled }, async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  try {
    const actors = { patient: await identity(app, "B"), professional: await identity(app, "A") };
    const closed = Date.now() - hours48 - 60_000;
    const limit = closed + hours48;
    const weak = await pendingClosure(db, actors, "a-weak", closed);
    await db.doc(`appointment_presence_23_qa/a-weak/windows/${weak.start}`)
      .update({ patient: adminFirestore.FieldValue.delete() });
    await pendingClosure(db, actors, "b-duplicate", closed, "b-duplicate-therapy");
    await pendingClosure(db, actors, "c-disputed", closed, "b-disputed-therapy");
    const dispute = await at(actors.patient, "c-disputed", "patient", "dispute", limit - 1);
    assert.equal(dispute.reason, "patient_dispute");

    await assert.rejects(runClosureExpiry23QA(app, { limit: 26 }), TypeError);
    const opts = { clock: () => limit, limit: 1 };
    const first = await runClosureExpiry23QA(app, opts);
    assert.equal(first.attempted, 1);
    assert.equal(first.outcomes.review_required, 1);
    assert.equal(first.hasMore, true);
    await assert.rejects(runClosureExpiry23QA(app, { ...opts, cursor: { id: "bad/id", deadlineAtMs: limit } }), TypeError);
    const pages = await Promise.all([1, 2].map(() => runClosureExpiry23QA(app, {
      ...opts, cursor: first.nextCursor,
    })));
    assert.equal(pages.reduce((total, p) => total + p.outcomes.eligible, 0), 0);
    assert.equal((await db.doc("citas/b-duplicate").get()).get("version"), 1);
    assert.equal((await context("a-weak")).closure.reason, "one_sided_evidence");
    assert.equal((await context("c-disputed")).closure.reason, "patient_dispute");
    await blocked(quote("therapist-a", "b-active"));
    await blocked(quote("therapist-a", "b-disputed-therapy"));

    for (const action of ["confirm", "dispute"]) {
      const id = `race-${action}`;
      await pendingClosure(db, actors, id, closed, id + "-therapy");
      await Promise.all([
        at(actors.patient, id, "patient", action, limit - 1),
        runClosureExpiry23QA(app, opts),
      ]);
      const latest = (await closure(db, id).get()).data();
      const appointment = (await db.doc(`citas/${id}`).get()).data();
      if (latest.patientDecision?.action === "dispute") {
        assert.equal(latest.state, "review_required");
        assert.equal(appointment.estado, "confirmada");
      } else {
        assert.equal(latest.state, "eligible");
        assert.equal(appointment.version, 2);
        assert.equal(latest.reason, "patient_confirmed");
      }
      await runClosureExpiry23QA(app, opts);
    }
    await pendingClosure(db, actors, "revoked", closed, "b-revoked-therapy");
    await db.doc("privacy_17_patients/patient-b/blocked/therapist-a").set({ blocked: true });
    assert.ok((await runClosureExpiry23QA(app, { ...opts, limit: 25 })).outcomes.review_required >= 1);
    assert.equal((await context("revoked")).closure.reason, "appointment_inconsistent");
    await blocked(quote("therapist-a", "b-revoked-therapy"));
  } finally { await adminApps.deleteApp(app); }
});

test("runner flag off leaves even an overdue closure and its hold untouched", { skip: !enabled || expiryEnabled }, async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  try {
    const actors = { patient: await identity(app, "B"), professional: await identity(app, "A") };
    await pendingClosure(db, actors, "runner-off", Date.now() - hours48 - 60_000);
    await assert.rejects(runClosureExpiry23QA(app), { code: "failed-precondition" });
    assert.equal((await closure(db, "runner-off").get()).get("state"), "pending_confirmation");
    await blocked(quote("therapist-a", "b-active"));
  } finally { await adminApps.deleteApp(app); }
});
