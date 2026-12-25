import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { createRequire } from "node:module";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall, seedPatient, seedSlots } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { applyProviderPayment } = require("../functions/src/payments/paymentAutomation");
const { localLumisEnabled } = require("../functions/src/lumis/sessionBudget");
const { reserveLumisUsage, claimLumisUsage, settleLumisUsage } = require("../functions/src/lumis/usageLedger");
const therapyId = "b-active";
let app, db, balance;

beforeEach(async () => {
  assert.equal(localLumisEnabled(), true);
  assert.equal(process.env.GCLOUD_PROJECT, "demo-lurems-followup");
  app = await seedPatient();
  db = adminFirestore.getFirestore(app);
  await seedSlots(db);
  balance = db.doc(`therapy_lumis_qa/${therapyId}`);
  await db.recursiveDelete(balance);
  await db.doc("reschedule_credit_demo_wallets/patient-b").delete();
});
after(async () => { if (app) await adminApps.deleteApp(app); });

const state = async () => (await balance.get()).data();
const call = (name, data) => httpCall("B", name, data);

async function book(slot, requestId) {
  const quote = await call("getBookingQuote", { therapistId: "therapist-a", therapyId, availabilitySlotId: slot });
  return call("reserveAppointment", {
    mode: "patient", terapeutaId: "therapist-a", terapiaId: therapyId, availabilitySlotId: slot,
    requestId, shareSurveyHistoryConsent: true, quoteId: quote.quoteId, confirmCreditDemo: Boolean(quote.creditDemo),
    paymentStatus: "confirmed", amountMinor: 1,
  });
}

const cancel = (appointmentId, requestId) =>
  call("changeAppointmentStatus", { appointmentId, mode: "patient", status: "cancelada", requestId });

test("the synthetic booking callable grants once, preserves a reschedule and revokes an authorized cancellation", async () => {
  const wallet = db.doc("reschedule_credit_demo_wallets/patient-b");
  await wallet.set({ currency: "PEN", availableMinor: 3000, heldMinor: 0, version: 1 });
  const pending = await book("review-ten", "lumis-mixed");
  assert.equal(pending.status, "awaiting_payment");
  assert.equal(await state(), undefined);
  const event = { action: "booking_demo_approve", attemptId: pending.bookingCreditAttemptId, payment: { transaction_amount: 1 } };
  await assert.rejects(httpCall("C", "manageRescheduleQA", event), { code: "permission-denied" });
  const approved = await Promise.all([
    call("manageRescheduleQA", event), call("manageRescheduleQA", event),
  ]);
  assert.deepEqual(approved.map(({ status }) => status), ["confirmed", "confirmed"]);
  const { appointmentId: sessionId } = await call("manageRescheduleQA", {
    action: "booking_demo_status", attemptId: pending.bookingCreditAttemptId,
  });
  assert.ok(sessionId);
  assert.equal((await state()).confirmationOrder, 1);
  assert.equal((await state()).remainingBudgetMicros, 2_000_000);

  await balance.update({ remainingBudgetMicros: 750_000 });
  const scope = { uid: "patient-b", therapyId, sessionId, operationId: "hold-real-session-qa" };
  const usage = { input: 125_000, cachedInput: 0, output: 0, reasoning: 0 };
  assert.equal((await reserveLumisUsage(app, scope, usage)).status, "reserved");
  assert.equal((await claimLumisUsage(app, scope, {
    provider: "fixture-v1", inputTokens: 125_000, maxOutputTokens: 0,
  })).claimed, true);
  assert.deepEqual(await call("getPatientLumisBalance", { therapyId }),
    { version: 1, status: "available", lumis: 25, percent: 25 });
  const reschedule = { appointmentId: sessionId, availabilitySlotId: "review-fourteen" };
  const quote = await call("getReschedulePaymentPreview", reschedule);
  const prepared = await call("manageRescheduleQA", { ...reschedule, action: "prepare", requestId: "lumis-reschedule", quoteId: quote.quoteId });
  assert.equal((await call("manageRescheduleQA", { action: "simulate_payment", attemptId: prepared.attemptId })).status, "confirmed_simulated");
  assert.equal((await state()).sessionId, sessionId);
  assert.equal((await state()).remainingBudgetMicros, 750_000);
  assert.equal((await state()).heldBudgetMicros, 250_000);

  await Promise.all([cancel(sessionId, "lumis-cancel"), cancel(sessionId, "lumis-cancel")]);
  assert.equal((await state()).remainingBudgetMicros, 0);
  assert.equal((await state()).status, "revoked");
  assert.equal((await state()).heldBudgetMicros, 0);
  assert.deepEqual(await settleLumisUsage(app, scope, {
    outcome: "completed", usage,
    evidence: { provider: "fixture-v1", operationId: scope.operationId, receiptId: "cancelled-session-fixture" },
  }),
    { status: "closed", heldMicros: 250_000, chargedMicros: 0 });
  assert.equal((await balance.collection("sessions").doc(sessionId).get()).data().revokedBy, "cancelled");

  await wallet.set({ currency: "PEN", availableMinor: 12000, heldMinor: 0, version: 9 });
  const covered = await book("review-ten", "lumis-covered");
  assert.equal((await state()).sessionId, covered.appointmentId);
  assert.equal((await state()).confirmationOrder, 2);
  assert.equal((await state()).remainingBudgetMicros, 2_000_000);
  await call("manageRescheduleQA", event);
  assert.equal((await state()).sessionId, covered.appointmentId);
  assert.equal((await balance.collection("sessions").get()).size, 2);
});

test("only a verified synthetic payment grants, and a full refund cannot be undone by a delayed receipt", async () => {
  const { appointmentId } = await book("review-ten", "lumis-provider");
  assert.equal(await state(), undefined);
  const operation = db.doc(`payment_operations/${appointmentId}`);
  await operation.update({ reconciliation: "automatic", providerAccountId: "123", providerMode: "test" });
  const config = { mode: "test", collectorId: "123" };
  const receipt = {
    id: 44121, external_reference: appointmentId, collector_id: 123, live_mode: false,
    transaction_amount: 120, currency_id: "PEN", status: "approved", date_approved: new Date().toISOString(),
  };
  assert.ok((await applyProviderPayment(db, { ...receipt, transaction_amount: 1 }, config)).exception);
  assert.equal(await state(), undefined);
  await Promise.all([applyProviderPayment(db, receipt, config), applyProviderPayment(db, receipt, config)]);
  assert.equal((await state()).confirmationOrder, 1);
  assert.equal((await state()).remainingBudgetMicros, 2_000_000);
  const refund = { ...receipt, status: "refunded", transaction_amount_refunded: 120 };
  assert.equal((await applyProviderPayment(db, refund, config)).status, "refunded");
  await applyProviderPayment(db, receipt, config);
  assert.equal((await state()).remainingBudgetMicros, 0);
  assert.equal((await balance.collection("sessions").doc(appointmentId).get()).data().revokedBy, "refunded");
});

test("balance reads are versioned and limited to the active patient's therapy", async () => {
  const { getPatientLumisBalance } = require("../functions/src/lumis/patientBalance");
  await assert.rejects(getPatientLumisBalance({ data: { therapyId } }), { code: "unauthenticated" });
  const read = (id, role = "B") => httpCall(role, "getPatientLumisBalance", { therapyId: id });
  const owned = (await db.doc(`terapias/${therapyId}`).get()).data();
  await db.doc("terapias/lumis-third").set({ ...owned, citas: [] });
  await db.doc("terapias/b-old").update({ estado: "activo" });
  await db.doc("terapias/lumis-other-owner").set({ ...owned, pacienteUid: "patient-c" });

  const { SESSION_BUDGET_V1: configuration } = require("../functions/src/lumis/sessionBudget");
  const other = db.doc("therapy_lumis_qa/b-old");
  await balance.set({
    configuration, status: "active", remainingBudgetMicros: 580_000,
    sessionId: "internal-fixture", confirmationOrder: 9,
  });
  await other.set({ configuration, status: "active", remainingBudgetMicros: 1_500_000 });
  await db.doc("therapy_lumis_qa/lumis-third").delete();
  assert.deepEqual(await read(therapyId), { version: 1, status: "available", lumis: 29, percent: 29 });
  assert.deepEqual(await read("b-old"), { version: 1, status: "available", lumis: 75, percent: 75 });
  assert.deepEqual(await read("lumis-third"), { version: 1, status: "no_grant" });
  for (const [id, role] of [["lumis-other-owner", "B"], [therapyId, "A"], [therapyId, "C"], ["missing", "B"]]) {
    await assert.rejects(read(id, role), { code: "permission-denied" });
  }

  await other.update({ status: "revoked" });
  assert.deepEqual(await read("b-old"), { version: 1, status: "available", lumis: 0, percent: 0 });
  await other.update({ "configuration.version": 999 });
  assert.deepEqual(await read("b-old"), { version: 1, status: "unavailable" });
  await db.doc("terapias/b-old").update({ estado: "finalizado" });
  await assert.rejects(read("b-old"), { code: "permission-denied" });

  const profile = db.doc("privacy_17_patients/patient-b");
  try {
    await profile.set({ status: "suspended" });
    await assert.rejects(read(therapyId), { code: "permission-denied" });
  } finally {
    await profile.delete();
  }
});
