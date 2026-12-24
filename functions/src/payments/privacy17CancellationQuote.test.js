const assert = require("node:assert/strict");
const test = require("node:test");
const {quotePrivacy17Cancellation} = require("./privacy17CancellationQuote");

const start = Date.parse("2027-03-01T15:00:00Z");
const hour = 3600000;
const appointment = {
  id: "qa-appointment", pacienteUid: "qa-patient", terapeutaId: "qa-professional",
  paymentOperationId: "qa-payment", paymentStatus: "confirmed", forma: "individual",
  fecha: "2027-03-01", hora: "10:00", modalidad: "remoto",
  paymentSnapshot: {amountMinor: 15001, currency: "PEN"},
};
const originalPayment = {
  id: "qa-payment", appointmentId: appointment.id, patientUid: appointment.pacienteUid,
  therapistId: appointment.terapeutaId, paymentReference: "qa-original",
  currency: "PEN", status: "confirmed", amountMinor: 15001,
};
const quote = (options) => quotePrivacy17Cancellation({
  appointment, originalPayment, originalFeeMinor: 750,
  cancelledBy: "patient", now: start - 24 * hour + 1, ...options,
});

test("penalties use strict cutoff and the confirmed original price and fee", () => {
  const result = quote({});
  assert.equal(result.penaltyMinor, 4500);
  assert.equal(result.gatewayFeeOnPenaltyMinor, 224);
  assert.equal(result.professionalNetMinor, 4276);
  assert.equal(result.platformMinor, 0);
  assert.equal(result.refundMinor, 10501);
  assert.equal(quote({now: start - 24 * hour}).penaltyMinor, 0);
  assert.equal(quote({now: start - 48 * hour - 1}).penaltyMinor, 0);
  const onsite = {...appointment, modalidad: "presencial"};
  assert.equal(quote({appointment: onsite, now: start - 48 * hour}).penaltyMinor, 0);
  assert.equal(quote({appointment: onsite, now: start - 48 * hour + 1}).penaltyMinor, 15001);
  assert.equal(quote({cancelledBy: "psychologist", appointment: onsite}).refundMinor, 15001);
});

test("unverified price, fee, timing and ownership yield no payment quote", () => {
  for (const input of [
    {originalFeeMinor: undefined},
    {originalPayment: {...originalPayment, status: "submitted"}},
    {originalPayment: {...originalPayment, therapistId: "qa-other-therapist"}},
    {originalPayment: {...originalPayment, amountMinor: 15000}},
    {now: start},
  ]) {
    assert.deepEqual(quote(input), {status: "payment_unverifiable"});
  }
});
