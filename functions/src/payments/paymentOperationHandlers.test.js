/* eslint-disable max-len */
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  assertPaymentTransition,
  quoteFromRate,
} = require("./paymentOperationHandlers");

const {validateCommercialPolicy} = require("./commercialPolicy");
const policy = validateCommercialPolicy({version: "unit-v1", status: "approved", approvalReference: "synthetic-unit-test",
  merchantAccount: "unit", holdMinutes: 60, submittedExpiration: "preserve_for_review",
  patientPastCancellation: "allow", patientPastReschedule: "allow", patientCancellationCutoffMinutes: 0, patientRescheduleCutoffMinutes: 0, refundMode: "manual_review",
  obligationTrigger: "payment_confirmed", rounding: "floor_professional_remainder_platform"});

test("booking quote snapshots the selected immutable rate", () => {
  const quote = quoteFromRate(
      "therapist-a",
      {paymentRateSelectionVersion: 4},
      "rate-120",
      {
        version: 3,
        name: "Sesión individual",
        amountMinor: 12000,
        currency: "PEN",
        paymentUrl: "https://mpago.la/synthetic",
        isTest: false,
        platformPercent: 20,
        psychologistPercent: 80,
      },
      policy,
  );

  assert.match(quote.quoteId, /^[a-f0-9]{64}$/);
  assert.equal(quote.amountMinor, 12000);
  assert.equal(quote.currency, "PEN");
  assert.equal(quote.reconciliation, "manual");
  assert.equal(quote.conditions.openingLinkDoesNotConfirmPayment, true);
  assert.equal(quote.conditions.providerReceiptIsNotFiscalDocument, true);
  assert.equal(quote.conditions.expirationPolicyConfigured, true);
});

test("payment reconciliation accepts explicit state transitions", () => {
  assert.throws(() => assertPaymentTransition("pending", "expired"));
  assert.equal(assertPaymentTransition("submitted", "confirmed"), "confirmed");
  assert.equal(
      assertPaymentTransition("refund_review", "refunded"),
      "refunded",
  );

  for (const [current, next] of [
    ["pending", "confirmed"],
    ["confirmed", "refunded"],
    ["cancelled", "confirmed"],
    ["refunded", "submitted"],
  ]) {
    assert.throws(
        () => assertPaymentTransition(current, next),
        (error) => error.code === "failed-precondition",
    );
  }
});

test("resolves the same catalog price for a slot at quote and reserve, invalidating stale selections", async (t) => {
  const {resolveBookingQuote} = require("./paymentOperationHandlers");
  const {assertCompatibleBooking} = require("./bookingOffers");
  const original = process.env.COMMERCIAL_POLICY_JSON;
  process.env.COMMERCIAL_POLICY_JSON = JSON.stringify(policy);
  t.after(() => {
    if (original === undefined) delete process.env.COMMERCIAL_POLICY_JSON;
    else process.env.COMMERCIAL_POLICY_JSON = original;
  });
  const makeRate = (amount) => ({active: true, version: 1, amountMinor: amount, isTest: false,
    currency: "PEN", name: "Sesión", paymentUrl: "https://mpago.la/example",
    platformPercent: 30, psychologistPercent: 70});
  const online = {rateId: "rate-online"};
  const remote = {modality: "Remoto", location: "Terapia Online", bookingOfferKey: "online"};
  const office = {modality: "Presencial", location: "Sede Centro · Dirección de prueba", bookingOfferKey: "sede-centro"};
  const docs = {
    "therapists/t/booking_offers/current": {version: 1, online,
      offices: [{id: "sede-centro", name: "Sede Centro", address: "Dirección de prueba", rateId: "rate-office"}]},
    "payment_rates/rate-online": makeRate(10500), "payment_rates/rate-office": makeRate(14600),
    "payment_rates/rate-legacy": makeRate(9800),
  };
  const db = {doc: (path) => ({path, get: async () => ({data: () => docs[path]})})};
  const booking = (slot, id, read = (ref) => ref.get()) =>
    resolveBookingQuote(db, read, "t", {paymentRateId: "rate-legacy"}, slot, id);
  assert.equal((await booking(remote, "r")).amountMinor, 10500);
  const quote = await booking(office, "p");
  assert.equal(quote.amountMinor, 14600);
  assert.equal((await booking({}, "legacy")).amountMinor, 9800);
  assert.equal((await booking(office, "p", (ref) => ref.get())).quoteId, quote.quoteId);
  assert.notEqual((await booking(office, "otro")).quoteId, quote.quoteId);
  const existing = {bookingOfferKey: "sede-centro", ubicacion: office.location, modalidad: "Presencial", paymentSnapshot: {amountMinor: quote.amountMinor}};
  assert.doesNotThrow(() => assertCompatibleBooking(existing, office));
  assert.throws(() => assertCompatibleBooking(existing, remote), {code: "failed-precondition"});
  const config = docs["therapists/t/booking_offers/current"];
  config.version++;
  config.offices[0].rateId = "rate-online";
  assert.notEqual((await booking(office, "p")).quoteId, quote.quoteId);
  assert.equal(existing.paymentSnapshot.amountMinor, 14600);
  config.offices[0].address += " nueva";
  await assert.rejects(booking(office, "p"), {code: "failed-precondition"});
});

test("quote changes with therapy stage, keeps each location's rates and never falls back for exploration", async (t) => {
  const {resolveBookingQuote, quoteStageContext} = require("./paymentOperationHandlers");
  const restore = {};
  for (const [key, value] of Object.entries({COMMERCIAL_POLICY_JSON: JSON.stringify(policy), ENABLE_EXPLORATORY_SESSIONS: "true"})) {
    restore[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(restore)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const rate = (amountMinor) => ({active: true, version: 1, amountMinor, name: "Sesión", currency: "PEN",
    paymentUrl: "https://mpago.la/qa", platformPercent: 30, psychologistPercent: 70});
  const docs = {
    "therapists/t/booking_offers/current": {version: 1, offices: [
      {id: "sur", name: "Sur", address: "Avenida ficticia", rateId: "regular", exploratory: {rateId: "explora"}},
    ]},
    "payment_rates/regular": rate(16000), "payment_rates/explora": rate(9000),
  };
  const db = {doc: (path) => path};
  const read = async (path) => ({data: () => docs[path]});
  const slot = {bookingOfferKey: "sur", modality: "Presencial", location: "Sur · Avenida ficticia"};
  const quote = (stage, selected = slot) => resolveBookingQuote(db, read, "t", {paymentRateId: "regular"}, selected, "slot", stage);
  const exploratory = await quote(quoteStageContext({etapaTerapeutica: "exploracion"}, "id-terapia"));
  const regular = await quote(quoteStageContext({etapaTerapeutica: "regular"}, "id-terapia"));
  assert.equal(exploratory.sessionStage, "exploracion");
  assert.equal(exploratory.amountMinor, 9000);
  assert.equal(regular.amountMinor, 16000);
  assert.notEqual(exploratory.quoteId, regular.quoteId);
  assert.notEqual(exploratory.quoteId, (await quote(quoteStageContext({etapaTerapeutica: "exploracion"}, "otra"))).quoteId);
  await assert.rejects(quote(quoteStageContext(null), {}), {code: "failed-precondition"});
});
