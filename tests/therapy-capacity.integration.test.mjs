import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";
import { accounts } from "./helpers/followup-fixtures.mjs";
import { httpCall, reserve, seedPatient, seedSlots } from "./helpers/patient-http.mjs";

let app, db;
const active = (who) => db.collection("terapias").where("pacienteUid", "==", accounts[who].uid)
    .where("estado", "==", "activo").get();
const seedActive = (id, overrides = {}) => db.doc(`terapias/${id}`).set({
  pacienteUid: accounts.B.uid, terapeutaId: "therapist-a", estado: "activo", citas: [],
  ...overrides,
});
const limit = {code: "failed-precondition", details: {reason: "active-therapy-limit", limit: 3}};
const prepare = async (who, slot, id) => {
  const quote = await httpCall(who, "getBookingQuote", {
    therapistId: "therapist-a", availabilitySlotId: slot, startNewTherapy: true,
  });
  assert.equal(quote.startNewTherapySupported, true);
  return {mode: "patient", terapeutaId: "therapist-a", availabilitySlotId: slot,
    requestId: id, quoteId: quote.quoteId, shareSurveyHistoryConsent: true, startNewTherapy: true};
};
const create = (who, data) => httpCall(who, "reserveAppointment", data);

before(async () => {app = await seedPatient(); db = adminFirestore.getFirestore(app);});
beforeEach(async () => {await seedPatient(); await seedSlots(db, "2099-01-15");});
after(async () => {if (app) await adminApps.deleteApp(app);});

test("first and second therapy: explicit new intent creates one independent therapy and retry is idempotent", async () => {
  assert.equal((await active("C")).size, 0);
  const first = await create("C", await prepare("C", "review-ten", "first-explicit"));
  assert.equal(first.startNewTherapySupported, true);
  assert.equal((await active("C")).size, 1);
  assert.equal((await active("B")).size, 1);
  const next = await prepare("B", "review-fourteen", "second-explicit");
  const second = await create("B", next);
  assert.equal(second.startNewTherapySupported, true);
  assert.notEqual(second.therapyId, "b-active");
  assert.equal((await active("B")).size, 2);
  assert.equal((await create("B", next)).therapyId, second.therapyId);
  assert.equal((await active("B")).size, 2);
  await assert.rejects(httpCall("B", "getBookingQuote", {
    therapistId: "therapist-a", therapyId: "b-active", startNewTherapy: true,
  }), {code: "invalid-argument"});
  await assert.rejects(create("B", {...next, requestId: "mutually-exclusive", terapiaId: "b-active"}),
      {code: "invalid-argument"});
});

test("two simultaneous new bookings for distinct slots can only fill one last active therapy", async () => {
  // Exploration is distinct from operational status and the fixture occupies one slot in the active count.
  await seedActive("active-exploration", {etapaTerapeutica: "exploracion"});
  const requests = await Promise.all([
    prepare("B", "review-ten", "capacity-race1"),
    prepare("B", "review-fourteen", "capacity-race2"),
  ]);
  const results = await Promise.allSettled(requests.map((data) => create("B", data)));
  assert.equal(results.filter(({status}) => status === "fulfilled").length, 1);
  const lost = results.findIndex(({status}) => status === "rejected");
  assert.notEqual(lost, -1);
  assert.equal(results[lost].reason.code, limit.code);
  assert.deepEqual(results[lost].reason.details, limit.details);
  assert.equal((await active("B")).size, 3);
  assert.equal((await db.doc(`therapist_availability/${requests[lost].availabilitySlotId}`).get()).data().status, "available");
  assert.equal((await db.doc(`appointment_operations/${accounts.B.uid}_${requests[lost].requestId}`).get()).exists, false);
  // Requesting a quote or booking an appointment in an already active therapy does not create a fourth.
  await prepare("B", requests[lost].availabilitySlotId, "at-cap-quote-only");
  const existing = await reserve(requests[lost].availabilitySlotId, "existing-at-cap");
  assert.equal(existing.therapyId, "b-active");
  assert.equal((await active("B")).size, 3);
});

test("a paused therapy cannot bypass the active limit; a new booking and reactivation serialize", async () => {
  await seedActive("active-second");
  const status = (therapyId, next, id) => httpCall("B", "changeTherapyStatus", {
    mode: "patient", therapyId, status: next, requestId: id,
  });
  const request = await prepare("B", "review-ten", "new-vs-reactivation");
  const results = await Promise.allSettled([
    create("B", request),
    status("b-old", "activo", "reactivation-vs-new"),
  ]);
  assert.equal(results.filter(({status}) => status === "fulfilled").length, 1);
  const error = results.find(({status}) => status === "rejected").reason;
  assert.equal(error.code, limit.code);
  assert.deepEqual(error.details, limit.details);
  assert.equal((await active("B")).size, 3);
  await seedActive("paused-extra", {estado: "pausado"});
  await assert.rejects(status("paused-extra", "activo", "reactivation-at-cap"), limit);
  assert.equal((await db.doc("terapias/paused-extra").get()).data().estado, "pausado");
  await status("active-second", "pausado", "release-capacity");
  await status("paused-extra", "activo", "reactivation-after-pause");
  assert.equal((await active("B")).size, 3);
});
