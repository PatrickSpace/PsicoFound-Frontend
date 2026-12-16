/* eslint-disable max-len */
const {test, beforeEach} = require("node:test");
const assert = require("node:assert/strict");
const {manageRescheduleQA} = require("./appointmentHandlers");
const {quotePaidReschedule, rescheduleQuoteId, reschedulePenaltyObligation} = require("../payments/reschedulePenalty");
const {environ} = {environ: {FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT: "demo-reschedule", ENABLE_RESCHEDULE_PENALTY_PREVIEW: "true"}};

const hour = 3600000;
const start = Date.parse("2040-01-02T15:00:00.000Z");
const target = new Date(start + 2 * hour).toISOString();

beforeEach(() => Object.assign(process.env, environ));

function fixture(modalidad = "Remoto", advance = hour) {
  const location = modalidad === "Remoto" ? "Terapia Online" : "Consultorio Centro";
  const original = {id: "a", version: 1, terapeutaId: "t", terapiaId: "therapy", pacienteUid: "patient",
    estado: "confirmada", startAtIso: new Date(start).toISOString(), modalidad, ubicacion: location,
    availabilitySlotId: "old", paymentOperationId: "orig", paymentStatus: "confirmed",
    paymentSnapshot: {amountMinor: 10000, currency: "PEN"}};
  const paid = {appointmentId: "a", patientUid: "patient", therapistId: "t", status: "confirmed", amountMinor: 10000,
    currency: "PEN", paymentReference: "old-synthetic-receipt"};
  const books = new Map(Object.entries({
    "citas/a": original, "terapias/therapy": {pacienteUid: "patient", terapeutaId: "t", citas: [{citaId: "a", ...original}]},
    "therapist_availability/old": {status: "booked", appointmentId: "a", bookedBy: "patient"},
    "therapist_availability/new": {status: "available", therapistId: "t", startAtIso: target, modality: modalidad, location},
    "therapist_availability/alternate": {status: "available", therapistId: "t", startAtIso: target, modality: modalidad, location},
    "payment_operations/orig": paid, "therapists/t": {uid: "therapist"},
    "professional_obligations/orig": {calculatedMinor: 7000, platformMinor: 3000},
  }));
  const snap = (key) => ({data: () => books.get(key), exists: books.has(key)});
  const db = {
    doc: (key) => ({key, id: key.split("/").at(-1), get: async () => snap(key)}),
    async runTransaction(callback) {
      const writes = [];
      const add = (action, ref, data) => writes.push([action, ref, data]);
      const result = await callback({
        get: async (ref) => {assert.equal(writes.length, 0, "Firestore reads must precede writes"); return snap(ref.key);},
        set: (ref, data) => add("set", ref, data),
        create: (ref, data) => add("create", ref, data),
        update: (ref, data) => add("update", ref, data),
      });
      for (const [action, ref, data] of writes) {
        if (action === "create") assert.equal(books.has(ref.key), false, "no duplicate record");
        if (action === "update") assert.equal(books.has(ref.key), true, "must update an existing record");
        books.set(ref.key, action === "update" ? {...books.get(ref.key), ...data} : data);
      }
      return result;
    },
  };
  let now = start - advance;
  const quote = quotePaidReschedule(original, paid, now);
  const quoteId = rescheduleQuoteId(quote, original, "new", target);
  const run = (action, input = {}, uid = "patient") => manageRescheduleQA({auth: {uid},
    data: {action, appointmentId: "a", availabilitySlotId: "new", requestId: "unit", quoteId, ...input}},
  {db, clock: () => now, requireAccess: async () => {}});
  return {run, original, paid, books, quote, advance: (ms) => {now += ms;}};
}

test("online: confirms only after simulated payment, credits the full S/30 to the psychologist, without duplicate settlement", async () => {
  const f = fixture();
  const {attemptId, status} = await f.run("prepare");
  assert.equal(status, "awaiting_payment");
  assert.equal(f.books.get("citas/a"), f.original);
  assert.equal(f.books.get("therapist_availability/new").status, "reschedule_qa_hold");
  assert.equal((await f.run("own_attempt")).quote.dueMinor, 3000);
  assert.equal((await f.run("prepare")).attemptId, attemptId);
  assert.equal((await f.run("simulate_payment", {attemptId})).status, "confirmed_simulated");
  assert.equal((await f.run("simulate_payment", {attemptId})).status, "confirmed_simulated");
  assert.equal(f.books.get("citas/a").availabilitySlotId, "new");
  assert.equal(f.books.get("therapist_availability/old").status, "available");
  assert.equal(f.books.get("therapist_availability/new").status, "booked");
  assert.equal(f.books.get("payment_operations/orig"), f.paid);
  assert.equal(f.books.get("professional_obligations/orig").calculatedMinor, 7000);
  assert.equal(f.books.get(`reschedule_qa_obligations/${attemptId}`).calculatedMinor, 3000);
  assert.equal(f.books.get(`reschedule_qa_obligations/${attemptId}`).platformMinor, 0);
  assert.equal([...f.books.keys()].filter((x) => x.startsWith("reschedule_qa_obligations/")).length, 1);
});

test("onsite late: no credit, S/100 difference belongs entirely to the psychologist", async () => {
  const f = fixture("Presencial");
  const {attemptId} = await f.run("prepare");
  assert.equal(f.quote.creditMinor, 0);
  assert.equal(f.quote.dueMinor, 10000);
  await f.run("simulate_payment", {attemptId});
  assert.equal(f.books.get(`reschedule_qa_obligations/${attemptId}`).pendingMinor, 10000);
});

test("at cutoff: fully credited and no penalty obligation", async () => {
  const f = fixture("Remoto", 24 * hour);
  const {attemptId} = await f.run("prepare");
  assert.equal(f.quote.dueMinor, 0);
  assert.equal((await f.run("simulate_payment", {attemptId})).status, "confirmed_simulated");
  assert.equal(f.books.has(`reschedule_qa_obligations/${attemptId}`), false);
});

test("abandoning, expiring or changing the original booking never settles a penalty", async () => {
  for (const reason of ["abandoned", "expired", "needs_review"]) {
    const f = fixture();
    const {attemptId} = await f.run("prepare");
    if (reason === "expired") f.advance(10 * 60000);
    if (reason === "needs_review") f.books.set("citas/a", {...f.original, version: 2});
    const result = await f.run(reason === "abandoned" ? "abandon" : reason === "expired" ? "own_attempt" : "simulate_payment", {attemptId});
    assert.equal(result.status, reason);
    assert.equal(f.books.get("citas/a").availabilitySlotId, "old");
    assert.equal(f.books.get("therapist_availability/new").status, "available");
    assert.equal(f.books.has(`reschedule_qa_obligations/${attemptId}`), false);
  }
});

test("authorization, stale quote and wrong environment all fail without writes", async () => {
  const f = fixture("Remoto", 24 * hour);
  const {books} = f;
  await assert.rejects(f.run("prepare", {}, "other"), {code: "permission-denied"});
  f.advance(1);
  await assert.rejects(f.run("prepare"), {code: "failed-precondition"});
  delete process.env.FUNCTIONS_EMULATOR;
  await assert.rejects(f.run("prepare"), {code: "failed-precondition"});
  assert.equal(books.get("therapist_availability/new").status, "available");
  assert.throws(() => reschedulePenaltyObligation({...f.quote, dueMinor: 42000}), /no cuadra/);
});
