/* eslint-disable max-len */
const {test, beforeEach} = require("node:test");
const assert = require("node:assert/strict");
const {manageRescheduleQA, getReschedulePaymentPreview, reserveAppointment} = require("./appointmentHandlers");
const {quotePaidReschedule, rescheduleQuoteId, reschedulePenaltyObligation} = require("../payments/reschedulePenalty");
const {environ} = {environ: {FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT: "demo-reschedule", ENABLE_RESCHEDULE_PENALTY_PREVIEW: "true"}};

const hour = 3600000;
const start = Date.parse("2040-01-02T15:00:00.000Z");
const target = new Date(start + 2 * hour).toISOString();

beforeEach(() => {
  Object.assign(process.env, environ); delete process.env.ENABLE_RESCHEDULE_CREDIT_DEMO;
});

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
  const snap = (key) => ({data: () => books.get(key), exists: books.has(key), ref: {key, id: key.split("/").at(-1)}, id: key.split("/").at(-1)});
  let newId=0; let transactionQueue=Promise.resolve();
  const query = (name, filters = [], max = Infinity) => ({
    where: (field, op, wanted) => query(name, [...filters, [field, op, wanted]], max),
    limit: (size) => query(name, filters, size),
    get: async () => ({docs: [...books.entries()].filter(([k, v]) => k.startsWith(name+"/") &&
      filters.every(([field, op, wanted]) => op==="==" ? v[field]===wanted : v[field]?.toMillis()<=wanted.toMillis()))
        .slice(0, max).map(([k])=>snap(k))}),
  });
  const db = {
    collection: (name) => ({doc: (key) => db.doc(name+"/"+(key || `generated-${++newId}`)), ...query(name)}),
    doc: (key) => ({key, id: key.split("/").at(-1), get: async () => snap(key),
      create: async (data)=>{
        if (books.has(key)) throw Object.assign(new Error("exists"), {code: 6}); books.set(key, data);
      },
      update: async (data)=>books.set(key, {...books.get(key), ...data}), set: async (data)=>books.set(key, data)}),
    runTransaction(callback) {
      const next = transactionQueue.then(async ()=>{
        const writes = [];
        const add = (action, ref, data) => writes.push([action, ref, data]);
        const result = await callback({
          get: async (ref) => {
            assert.equal(writes.length, 0, "Firestore reads must precede writes"); return ref.key ? snap(ref.key) : ref.get();
          },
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
      });
      transactionQueue=next.catch(()=>{});
      return next;
    },
  };
  let now = start - advance;
  const quote = quotePaidReschedule(original, paid, now);
  const quoteId = rescheduleQuoteId(quote, original, "new", target);
  const run = (action, input = {}, uid = "patient") => manageRescheduleQA({auth: {uid},
    data: {action, appointmentId: "a", availabilitySlotId: "new", requestId: "unit", quoteId, ...input}},
  {db, clock: () => now, requireAccess: async () => {}});
  return {run, original, paid, books, quote, db, clock: ()=>now, advance: (ms) => {
    now += ms;
  }};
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

function enableDynamic(f, amountMinor) {
  process.env.ENABLE_RESCHEDULE_CREDIT_DEMO = "true";
  process.env.COMMERCIAL_POLICY_JSON = JSON.stringify({version: "unit-v1", status: "synthetic", approvalReference: "fixture", merchantAccount: "unit", holdMinutes: 10, submittedExpiration: "expire", patientPastCancellation: "manual_review", patientPastReschedule: "manual_review", patientCancellationCutoffMinutes: 0, patientRescheduleCutoffMinutes: 0, refundMode: "manual_review", obligationTrigger: "payment_confirmed", rounding: "floor_professional_remainder_platform"});
  f.books.set("therapists/t", {uid: "therapist", paymentRateId: "r", paymentRateSelectionVersion: 1});
  f.books.set("payment_rates/r", {name: "Prueba", active: true, isTest: true, amountMinor, currency: "PEN", version: 1, paymentUrl: "https://mpago.la/test", platformPercent: 30, psychologistPercent: 70});
  f.books.set("reschedule_credit_demo_wallets/patient", {currency: "PEN", availableMinor: 500, heldMinor: 0, version: 0});
  return getReschedulePaymentPreview({auth: {uid: "patient"}, data: {appointmentId: "a", availabilitySlotId: "new"}},
      {db: f.db, clock: f.clock, requireAccess: async ()=>{}});
}

test("dynamic opt-in controller and UI contract price S/60: surplus credited, no checkout", async ()=>{
  const f=fixture();
  const q=await enableDynamic(f, 6000);
  assert.deepEqual([q.newPriceMinor, q.penaltyMinor, q.dueMinor, q.extraCreditMinor], [6000, 3000, 0, 1000]);
  const {attemptId}=await f.run("prepare", {quoteId: q.quoteId});
  assert.equal(f.books.get("citas/a").availabilitySlotId, "old");
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 500);
  assert.equal(f.books.get(`reschedule_qa_operations/${attemptId}`).demoCheckout, null);
  assert.equal((await f.run("simulate_payment", {attemptId})).status, "confirmed_simulated");
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 1500);
  assert.equal(f.books.get("citas/a").paymentOperationId, attemptId);
  assert.equal(f.books.get(`payment_operations/${attemptId}`).externalPaidMinor, 0);
  assert.equal(f.books.get("payment_operations/orig"), f.paid);
  assert.equal(f.books.get("professional_obligations/orig").pendingMinor, 0);
  assert.equal(f.books.get(`reschedule_credit_demo_penalties/${attemptId}`).status, "fee_review");
  assert.equal((await f.run("simulate_payment", {attemptId})).status, "confirmed_simulated");
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 1500);
});
test("dynamic opt-in price S/100 holds wallet and creates S/25 synthetic Checkout; abandonment reverses hold", async ()=>{
  const f=fixture();
  const q=await enableDynamic(f, 10000);
  assert.deepEqual([q.appliedOriginalMinor, q.appliedWalletMinor, q.dueMinor], [7000, 500, 2500]);
  const {attemptId}=await f.run("prepare", {quoteId: q.quoteId});
  assert.equal(f.books.get(`reschedule_qa_operations/${attemptId}`).demoCheckout.items[0].unit_price, 25);
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").heldMinor, 500);
  assert.equal(f.books.get("citas/a").availabilitySlotId, "old");
  await f.run("abandon", {attemptId});
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 500);
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").heldMinor, 0);
  assert.equal(f.books.get("reschedule_credit_demo_fundings/orig").heldBy, "");
  assert.equal(f.books.get("therapist_availability/new").status, "available");
});

test("new reservation controller with credit from prior therapist: one use across two different psychologists", async ()=>{
  const f=fixture();
  await enableDynamic(f, 6000);
  f.books.set("users/patient", {nombre: "QA", email: "qa@example.invalid", roles: ["patient"]});
  f.books.set("survey_summaries/patient", {confirmed: true, summary: {fixture: true}, sessionId: "s"});
  const {resolveBookingQuote}=require("../payments/paymentOperationHandlers");
  const {quoteNewBookingCredit}=require("../payments/rescheduleCredit");
  for (const therapistId of ["other1", "other2"]) {
    f.books.set(`terapias/${therapistId}`, {estado: "activo", pacienteUid: "patient", terapeutaId: therapistId, citas: []});
    f.books.set(`therapists/${therapistId}`, {uid: therapistId, paymentRateId: "r", paymentRateSelectionVersion: 1});
    f.books.set(`therapist_availability/${therapistId}`, {status: "available", therapistId, startAtIso: target, modality: "Remoto", location: "Terapia Online"});
  }
  const initial=f.books.get("reschedule_credit_demo_wallets/patient");
  async function forTherapist(t) {
    const slot=f.books.get(`therapist_availability/${t}`);
    const rate=await resolveBookingQuote(f.db, (ref)=>ref.get(), t, f.books.get(`therapists/${t}`), slot, t);
    return quoteNewBookingCredit(rate, initial, "patient");
  }
  const q1=await forTherapist("other1"); const q2=await forTherapist("other2");
  const reserve=(t, q, confirm=true)=>reserveAppointment({auth: {uid: "patient"}, data: {mode: "patient", terapiaId: t, terapeutaId: t, availabilitySlotId: t, requestId: t, quoteId: q.quoteId, confirmCreditDemo: confirm, shareSurveyHistoryConsent: true}},
      {db: f.db, clock: f.clock, requireAccess: async ()=>{}});
  await assert.rejects(reserve("other1", q1, false), {code: "failed-precondition"});
  const outcomes=await Promise.allSettled([reserve("other1", q1), reserve("other2", q2)]);
  assert.equal(outcomes[0].status, "fulfilled");
  assert.equal(outcomes[1].status, "rejected");
  assert.equal(outcomes[1].reason.code, "aborted");
  const result=outcomes[0].value;
  const attemptId=result.bookingCreditAttemptId;
  const attempt=f.books.get(`reschedule_credit_demo_new_bookings/${attemptId}`);
  assert.equal(result.status, "awaiting_payment");
  assert.equal(f.books.has(`payment_operations/${attempt.appointment.id}`), false);
  assert.equal(f.books.has(`citas/${attempt.appointment.id}`), false);
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 0);
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").heldMinor, 500);
  assert.equal(f.books.get("therapist_availability/other2").status, "available");
  const again=await reserve("other1", q1);
  assert.equal(again.bookingCreditAttemptId, attemptId);
  const payment={...providerFixture("5555", attemptId, f.clock()), transaction_amount: 55};
  const settled=await applyDemoProviderPayment(f.db, payment, demoConfig, f.clock);
  assert.equal(settled.status, "confirmed");
  assert.equal(f.books.get(`payment_operations/${settled.appointmentId}`).externalPaidMinor, 5500);
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").heldMinor, 0);
  assert.equal(f.books.get("therapist_availability/other1").status, "booked");
  assert.equal((await applyDemoProviderPayment(f.db, payment, demoConfig, f.clock)).status, "confirmed");
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 0);
});

test("dynamic difference simulated approval verifies and registers unique receipt", async ()=>{
  const f=fixture();
  const q=await enableDynamic(f, 10000);
  const {attemptId}=await f.run("prepare", {quoteId: q.quoteId});
  assert.equal((await f.run("simulate_payment", {attemptId})).status, "confirmed_simulated");
  const records=[...f.books].filter(([key])=>key.startsWith("reschedule_credit_demo_receipts/"));
  assert.equal(records.length, 1); assert.equal(records[0][1].operationId, attemptId);
  assert.equal(f.books.get(`payment_operations/${attemptId}`).externalPaidMinor, 2500);
  assert.equal((await f.run("simulate_payment", {attemptId})).status, "confirmed_simulated");
  assert.equal([...f.books.keys()].filter((key)=>key.startsWith("reschedule_credit_demo_receipts/")).length, 1);
});

const {createHmac}=require("node:crypto");
const {providerClient}=require("../payments/mercadoPago");
const {ingestDemoNotification, processDemoInbox, applyDemoProviderPayment, recoverDemoCreditAttempts, scheduledDemoRecovery}=require("../payments/rescheduleCreditInbox");
const demoConfig={collectorId: "1", mode: "test"};
const secret="fixture-secret-never-real";
function notification(paymentId, valid=true) {
  const reqId="request-fixture";
  const ts="1797550384";
  const signature=createHmac("sha256", secret).update(`id:${paymentId};request-id:${reqId};ts:${ts};`).digest("hex");
  const req={method: "POST", query: {"data.id": paymentId, "type": "payment"}, body: {data: {id: paymentId}}, get: (k)=>k==="x-request-id"?reqId:`ts=${ts},v1=${valid?signature:"abc"}`};
  const res={code: 0, status(code) {
    this.code=code; return this;
  }, end() {
    return this.code;
  }};
  return {req, res};
}
function providerFixture(id, attemptId, now, status="approved") {
  return {id, collector_id: "1", live_mode: false, external_reference: attemptId, currency_id: "PEN", transaction_amount: 25, status, date_approved: new Date(now).toISOString()};
}
test("signed synthetic webhook verifies provider via injected API, duplicate and chargeback are safe", async ()=>{
  const f=fixture(); const q=await enableDynamic(f, 10000);
  const {attemptId}=await f.run("prepare", {quoteId: q.quoteId});
  const opts={db: f.db, config: demoConfig, secret};
  const invalid=notification("1001", false);
  assert.equal(await ingestDemoNotification(invalid.req, invalid.res, opts), 401);
  assert.equal([...f.books.keys()].filter((k)=>k.startsWith("reschedule_credit_demo_inbox/")).length, 0);
  const valid=notification("1001");
  assert.equal(await ingestDemoNotification(valid.req, valid.res, opts), 200);
  assert.equal(await ingestDemoNotification(valid.req, valid.res, opts), 200);
  assert.equal(f.books.get("citas/a").availabilitySlotId, "old");
  const records=[...f.books.keys()].filter((k)=>k.startsWith("reschedule_credit_demo_inbox/"));
  assert.equal(records.length, 1);
  const payment=providerFixture("1001", attemptId, f.clock());
  let calls=0;
  const client=providerClient("test-fixture", async (url)=>{
    calls++; assert.match(url, /\/v1\/payments\/1001$/); return {ok: true, json: async ()=>payment};
  });
  await processDemoInbox(f.db, records[0].split("/")[1], client, demoConfig, f.clock);
  assert.equal(calls, 1);
  assert.equal(f.books.get(records[0]).status, "done");
  assert.equal(f.books.get("citas/a").availabilitySlotId, "new");
  assert.equal(f.books.get("reschedule_credit_demo_receipts/1001").operationId, attemptId);
  assert.equal((await applyDemoProviderPayment(f.db, payment, demoConfig, f.clock)).status, "confirmed_simulated");
  assert.equal((await applyDemoProviderPayment(f.db, {...payment, status: "charged_back"}, demoConfig, f.clock)).status, "needs_review");
  assert.equal(f.books.get(`reschedule_credit_demo_review/${attemptId}_1001`).reason, "refund_or_chargeback");
  assert.equal(f.books.get("citas/a").availabilitySlotId, "new");
});
test("recovery releases expired hold, late approval is review, original survives", async ()=>{
  const f=fixture(); const q=await enableDynamic(f, 10000);
  const {attemptId}=await f.run("prepare", {quoteId: q.quoteId});
  f.advance(11*60000);
  const client={getPayment: async ()=>{
    throw new Error("not expected");
  }, searchPayments: async ()=>[]};
  await recoverDemoCreditAttempts(f.db, {client, config: demoConfig, clock: f.clock});
  assert.equal(f.books.get(`reschedule_qa_operations/${attemptId}`).status, "expired");
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 500);
  assert.equal(f.books.get("therapist_availability/new").status, "available");
  assert.equal(f.books.get("citas/a").availabilitySlotId, "old");
  assert.equal((await applyDemoProviderPayment(f.db, providerFixture("2222", attemptId, f.clock()), demoConfig, f.clock)).status, "needs_review");
  assert.equal(f.books.get(`reschedule_credit_demo_review/${attemptId}_2222`).reason, "late_or_closed_payment");
  delete process.env.ENABLE_RESCHEDULE_CREDIT_DEMO;
  await assert.rejects(recoverDemoCreditAttempts(f.db, {client, config: demoConfig, clock: f.clock}), /no habilitada/);
});
test("API rejected payment releases reservation and wallet without moving original", async ()=>{
  const f=fixture(); const q=await enableDynamic(f, 10000);
  const {attemptId}=await f.run("prepare", {quoteId: q.quoteId});
  const result=await applyDemoProviderPayment(f.db, providerFixture("3333", attemptId, f.clock(), "rejected"), demoConfig, f.clock);
  assert.equal(result.status, "abandoned");
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 500);
  assert.equal(f.books.get("citas/a").availabilitySlotId, "old");
});

test("scheduled demo synthetic API recovers a lost webhook and records later reversal", async ()=>{
  const f=fixture(); const q=await enableDynamic(f, 10000);
  const {attemptId}=await f.run("prepare", {quoteId: q.quoteId});
  const payment=providerFixture("4444", attemptId, f.clock());
  const fixtureKey="reschedule_credit_demo_provider_fixtures/4444";
  f.books.set(fixtureKey, payment);
  await scheduledDemoRecovery(f.db, f.clock);
  assert.equal(f.books.get("citas/a").availabilitySlotId, "new");
  assert.equal(f.books.get("reschedule_credit_demo_receipts/4444").operationId, attemptId);
  f.books.set(fixtureKey, {...payment, status: "charged_back"});
  await scheduledDemoRecovery(f.db, f.clock);
  assert.equal(f.books.get(`reschedule_credit_demo_review/${attemptId}_4444`).reason, "refund_or_chargeback");
  assert.equal(f.books.get("citas/a").availabilitySlotId, "new");
});

async function creditBookingFixture(walletMinor=500, price=6000, startNewTherapy=false) {
  const f=fixture();
  await enableDynamic(f, price);
  f.books.set("reschedule_credit_demo_wallets/patient", {currency: "PEN", availableMinor: walletMinor, heldMinor: 0, version: 1});
  f.books.set("users/patient", {nombre: "QA", email: "qa@example.invalid", roles: ["patient"]});
  f.books.set("survey_summaries/patient", {confirmed: true, summary: {fixture: true}, sessionId: "s"});
  f.books.set("terapias/other", {estado: "activo", pacienteUid: "patient", terapeutaId: "other", citas: []});
  f.books.set("therapists/other", {uid: "other", paymentRateId: "r", paymentRateSelectionVersion: 1});
  f.books.set("therapist_availability/future", {status: "available", therapistId: "other", startAtIso: target, modality: "Remoto", location: "Terapia Online"});
  const {resolveBookingQuote}=require("../payments/paymentOperationHandlers");
  const {quoteNewBookingCredit}=require("../payments/rescheduleCredit");
  const quote=quoteNewBookingCredit(await resolveBookingQuote(f.db, (ref)=>ref.get(), "other", f.books.get("therapists/other"), f.books.get("therapist_availability/future"), "future"), f.books.get("reschedule_credit_demo_wallets/patient"), "patient");
  const result=await reserveAppointment({auth: {uid: "patient"}, data: {mode: "patient", ...(startNewTherapy ? {startNewTherapy: true} : {terapiaId: "other"}),
    terapeutaId: "other", availabilitySlotId: "future", requestId: "credit-booking", quoteId: quote.quoteId, confirmCreditDemo: true, shareSurveyHistoryConsent: true}},
  {db: f.db, clock: f.clock, requireAccess: async ()=>{}});
  return {f, result, quote};
}
test("entirely covered new booking confirms immediately without Checkout", async ()=>{
  const {f, result}=await creditBookingFixture(8000, 6000);
  assert.ok(result.appointmentId);
  assert.equal(f.books.get(`payment_operations/${result.appointmentId}`).externalPaidMinor, 0);
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 2000);
  assert.equal(f.books.get("therapist_availability/future").status, "booked");
  assert.equal([...f.books.keys()].filter((k)=>k.startsWith("reschedule_credit_demo_new_bookings/")).length, 0);
});
test("new booking reject releases preserved credit and slot, no appointment", async ()=>{
  const {f, result}=await creditBookingFixture();
  const id=result.bookingCreditAttemptId;
  const payment={...providerFixture("6666", id, f.clock(), "rejected"), transaction_amount: 55};
  assert.equal((await applyDemoProviderPayment(f.db, payment, demoConfig, f.clock)).status, "released");
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 500);
  assert.equal(f.books.get("therapist_availability/future").status, "available");
  const attempt=f.books.get(`reschedule_credit_demo_new_bookings/${id}`);
  assert.equal(f.books.has(`citas/${attempt.appointment.id}`), false);
});
test("new booking expires without payment; late approval requires review and no debit", async ()=>{
  const {f, result}=await creditBookingFixture();
  const id=result.bookingCreditAttemptId;
  f.advance(60*60000);
  await recoverDemoCreditAttempts(f.db, {client: {getPayment: async ()=>{}, searchPayments: async ()=>[]}, config: demoConfig, clock: f.clock});
  const attempt=f.books.get(`reschedule_credit_demo_new_bookings/${id}`);
  assert.equal(attempt.status, "expired");
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 500);
  assert.equal(f.books.get("therapist_availability/future").status, "available");
  const late={...providerFixture("7777", id, f.clock()), transaction_amount: 55};
  assert.equal((await applyDemoProviderPayment(f.db, late, demoConfig, f.clock)).status, "needs_review");
  assert.equal(f.books.has(`payment_operations/${attempt.appointment.id}`), false);
});
test("new booking recovered by scheduled synthetic API, reversals review only", async ()=>{
  const {f, result}=await creditBookingFixture();
  const id=result.bookingCreditAttemptId;
  const payment={...providerFixture("8888", id, f.clock()), transaction_amount: 55};
  f.books.set("reschedule_credit_demo_provider_fixtures/8888", payment);
  await scheduledDemoRecovery(f.db, f.clock);
  const attempt=f.books.get(`reschedule_credit_demo_new_bookings/${id}`);
  assert.equal(attempt.status, "confirmed");
  assert.equal(f.books.get(`payment_operations/${attempt.appointment.id}`).externalPaidMinor, 5500);
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").heldMinor, 0);
  f.books.set("reschedule_credit_demo_provider_fixtures/8888", {...payment, status: "charged_back"});
  await scheduledDemoRecovery(f.db, f.clock);
  assert.equal(f.books.get(`reschedule_credit_demo_review/${id}_8888`).reason, "refund_or_chargeback");
});


test("a synthetic payment cannot create a fourth therapy after its initial hold", async ()=>{
  const {f, result}=await creditBookingFixture(500, 6000, true);
  assert.equal(result.startNewTherapySupported, true);
  const id=result.bookingCreditAttemptId; const attempt=f.books.get(`reschedule_credit_demo_new_bookings/${id}`);
  assert.equal(attempt.startNewTherapy, true);
  for (const therapyId of ["filling-first", "filling-second"]) {
    f.books.set(`terapias/${therapyId}`, {estado: "activo", pacienteUid: "patient", terapeutaId: "other", citas: []});
  }
  const payment={...providerFixture("9999", id, f.clock()), transaction_amount: 55};
  const settled=await applyDemoProviderPayment(f.db, payment, demoConfig, f.clock);
  assert.equal(settled.status, "needs_review");
  assert.equal(f.books.get(`reschedule_credit_demo_review/${id}_9999`).reason, "active-therapy-limit");
  assert.equal(f.books.get("therapist_availability/future").status, "available");
  assert.equal(f.books.get("reschedule_credit_demo_wallets/patient").availableMinor, 500);
  assert.equal(f.books.has(`terapias/${attempt.appointment.terapiaId}`), false);
  assert.equal(f.books.has(`citas/${attempt.appointment.id}`), false);
  assert.equal(f.books.has(`payment_operations/${attempt.appointment.id}`), false);
});

test("simultaneous explicit reservations at the last active spot create only once and keep the other slot available", async ()=>{
  const {f, result}=await creditBookingFixture(18000, 6000, true);
  assert.ok(result.therapyId);
  assert.notEqual(result.therapyId, "other");
  const ownsActive = () => [...f.books.entries()].filter(([key, row])=>key.startsWith("terapias/") &&
    row.pacienteUid==="patient" && row.estado==="activo");
  assert.equal(ownsActive().length, 2);
  const {resolveBookingQuote}=require("../payments/paymentOperationHandlers");
  const {quoteNewBookingCredit}=require("../payments/rescheduleCredit");
  const wallet=f.books.get("reschedule_credit_demo_wallets/patient");
  const request = async (id)=> {
    const slot = {...f.books.get("therapist_availability/future"), status: "available", bookedBy: "", appointmentId: ""};
    f.books.set(`therapist_availability/${id}`, slot);
    const quote=quoteNewBookingCredit(await resolveBookingQuote(f.db, (ref)=>ref.get(), "other",
        f.books.get("therapists/other"), slot, id), wallet, "patient");
    return {mode: "patient", startNewTherapy: true, terapeutaId: "other", availabilitySlotId: id,
      requestId: id, quoteId: quote.quoteId, confirmCreditDemo: true, shareSurveyHistoryConsent: true};
  };
  const requests=await Promise.all([request("left-final-slot"), request("right-final-slot")]);
  const call=(data)=>reserveAppointment({auth: {uid: "patient"}, data}, {db: f.db, clock: f.clock, requireAccess: async ()=>{}});
  const results=await Promise.allSettled(requests.map(call));
  assert.equal(results.filter(({status})=>status==="fulfilled").length, 1);
  const lost=results.findIndex(({status})=>status==="rejected");
  assert.notEqual(lost, -1);
  assert.equal(results[lost].reason.code, "failed-precondition");
  assert.deepEqual(results[lost].reason.details, {reason: "active-therapy-limit", limit: 3});
  assert.equal(ownsActive().length, 3);
  assert.equal(f.books.get(`therapist_availability/${requests[lost].availabilitySlotId}`).status, "available");
  assert.equal(f.books.has(`appointment_operations/patient_${requests[lost].requestId}`), false);
  const winner=(lost+1)%2;
  assert.equal((await call(requests[winner])).therapyId, results[winner].value.therapyId);
  assert.equal(ownsActive().length, 3);
});
