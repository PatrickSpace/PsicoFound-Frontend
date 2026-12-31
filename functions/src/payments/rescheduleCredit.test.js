/* eslint-disable max-len */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {rescheduleCreditEnabled, buildCreditQuote, reserveWallet, resolveWallet, penaltyAccounting, classifyVerifiedPayment} = require("./rescheduleCredit");
const start = Date.parse("2030-01-01T15:00:00.000Z"); const hour = 3600000;
const appointment = {id: "a", pacienteUid: "p", version: 1, modalidad: "Online", paymentStatus: "confirmed", paymentOperationId: "prior", paymentSnapshot: {amountMinor: 10000, currency: "PEN"}, startAtIso: new Date(start).toISOString()};
const funding = {id: "prior", status: "confirmed", amountMinor: 10000, currency: "PEN", appointmentId: "a", patientUid: "p"};
const wallet = {currency: "PEN", availableMinor: 500, heldMinor: 0, version: 0};
function quote(changes={}) {
  return buildCreditQuote({appointment, funding, newPriceMinor: 10000, creditWallet: wallet, now: start-hour, slotId: "slot", rateId: "r", rateVersion: 2, ...changes});
}
test("higher price consumes original and wallet first; conserves balance", ()=>{
  const q=quote({newPriceMinor: 11000});
  assert.deepEqual([q.penaltyMinor, q.appliedOriginalMinor, q.appliedWalletMinor, q.dueMinor, q.extraCreditMinor], [3000, 7000, 500, 3500, 0]);
  const reserved=reserveWallet(wallet, q);
  assert.deepEqual([reserved.availableMinor, reserved.heldMinor], [0, 500]);
  assert.deepEqual(resolveWallet(reserved, q, false), {currency: "PEN", availableMinor: 500, heldMinor: 0, version: 2});
  assert.deepEqual(resolveWallet(reserved, q, true), {currency: "PEN", availableMinor: 0, heldMinor: 0, version: 2});
});
test("cheaper rebooking credits surplus and needs no external payment", ()=>{
  const q=quote({newPriceMinor: 6000});
  assert.deepEqual([q.penaltyMinor, q.appliedOriginalMinor, q.appliedWalletMinor, q.dueMinor, q.extraCreditMinor], [3000, 6000, 0, 0, 1000]);
  assert.equal(resolveWallet(reserveWallet(wallet, q), q, true).availableMinor, 1500);
  assert.equal(resolveWallet(reserveWallet(wallet, q), q, false).availableMinor, 500);
});
test("same patient wallet available for a different therapist and full coverage", ()=>{
  const q=quote({newPriceMinor: 7500, slotId: "other-professional-slot"});
  assert.equal(q.dueMinor, 0);
  assert.equal(q.appliedWalletMinor, 500);
});
test("strict cutoffs and onsite penalty", ()=>{
  assert.equal(quote({now: start-24*hour}).penaltyMinor, 0);
  const onsite={...appointment, modalidad: "Presencial"};
  assert.equal(quote({appointment: onsite, now: start-48*hour}).penaltyMinor, 0);
  assert.equal(quote({appointment: onsite, now: start-48*hour+1}).penaltyMinor, 10000);
});
test("no stale, reused or unconfirmed payment and no stale wallet spending", ()=>{
  for (const f of [{consumedBy: "other"}, {refundPending: true}, {status: "pending"}, {patientUid: "victim"}, {amountMinor: 999}]) assert.equal(quote({funding: {...funding, ...f}}).status, "manual_review");
  const q=quote(); assert.throws(()=>reserveWallet({...wallet, version: 1}, q)); assert.throws(()=>reserveWallet(wallet, {...q, dueMinor: 0}));
});
test("penalty fee remains review; no payout guessed", ()=>{
  assert.deepEqual(penaltyAccounting(quote(), null, "original"), {therapistId: "original", grossMinor: 3000, platformMinor: 0, status: "fee_review"});
  const p=penaltyAccounting(quote(), 450, "original");
  assert.equal(p.proposedNetMinor, 2865); assert.equal(p.attributedFeeMinor, 135); assert.equal(p.status, "fee_allocation_review");
});
test("provider only approves matching timely payment; duplicates/late/refunds review", ()=>{
  const q=quote();
  const op={id: "x", status: "awaiting_payment", quote: q, expiresAtMs: start-1};
  const config={collectorId: "123", mode: "test"};
  const p={id: 12345, collector_id: 123, live_mode: false, external_reference: "x", currency_id: "PEN", transaction_amount: q.dueMinor/100, date_approved: new Date(start-hour).toISOString(), status: "approved"};
  const call=(payment=p, operation=op, now=start-hour, receiptOwner)=>classifyVerifiedPayment({payment, operation, config, now, receiptOwner});
  assert.equal(call().action, "confirm");
  assert.equal(call({...p, transaction_amount: 1}).reason, "amount_mismatch");
  assert.equal(call(p, op, start).reason, "late_or_closed_payment");
  assert.equal(call(p, op, start-hour, "other").reason, "receipt_reused");
  assert.equal(call({...p, status: "rejected"}).action, "release");
  assert.equal(call({...p, status: "charged_back"}).reason, "refund_or_chargeback");
  assert.equal(call(p, {...op, status: "confirmed", paymentId: "12345"}).action, "unchanged");
  assert.equal(call(p, {...op, status: "confirmed", paymentId: "67890"}).reason, "duplicate_payment");
});
test("demo flag is opt in and cannot run on production", ()=>{
  const e={ENABLE_RESCHEDULE_CREDIT_DEMO: "true", FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT: "demo-lurems"};
  assert.equal(rescheduleCreditEnabled(e), true);
  assert.equal(rescheduleCreditEnabled({...e, GCLOUD_PROJECT: "psicosaas-3c819"}), false);
  assert.equal(rescheduleCreditEnabled({...e, FUNCTIONS_EMULATOR: "false"}), false);
  assert.equal(rescheduleCreditEnabled({...e, ENABLE_RESCHEDULE_CREDIT_DEMO: "false"}), false);
});
const {quoteNewBookingCredit, spendNewBookingCredit}=require("./rescheduleCredit");
test("new reservation applies same patient credit with another therapist, binds wallet version, rejects replay", ()=>{
  const first={quoteId: "first-rate-slot", therapistId: "different-from-original", amountMinor: 1000, currency: "PEN"};
  const second={...first, quoteId: "another-slot", therapistId: "third"};
  const q1=quoteNewBookingCredit(first, wallet, "p"); const q2=quoteNewBookingCredit(second, wallet, "p");
  assert.notEqual(q1.quoteId, q2.quoteId);
  assert.deepEqual(q1.creditDemo, {appliedWalletMinor: 500, dueMinor: 500, walletVersion: 0});
  const spent=spendNewBookingCredit(wallet, q1);
  assert.equal(spent.availableMinor, 0);
  assert.throws(()=>spendNewBookingCredit(spent, q2), /Saldo cambió/);
  assert.equal(quoteNewBookingCredit(second, spent, "p"), second);
  assert.equal(quoteNewBookingCredit({...second, amountMinor: 400}, wallet, "p").creditDemo.dueMinor, 0);
});
