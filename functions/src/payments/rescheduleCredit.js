/* eslint-disable max-len */
const {fingerprint} = require("./commercialPolicy");
const {assessPatientReschedulePenalty} = require("./reschedulePenalty");
const {validatePayment, amountMinor} = require("./mercadoPago");

// Strictly a demo candidate until appointment, receipt, accounting and access
// rules have all been validated together. Never activate based on client data.
function rescheduleCreditEnabled(env = process.env) {
  return env.ENABLE_RESCHEDULE_CREDIT_DEMO === "true" && env.FUNCTIONS_EMULATOR === "true" &&
    /^demo-[a-z0-9-]+$/.test(env.GCLOUD_PROJECT || "");
}
const money = (n) => Number.isSafeInteger(n) && n >= 0;
function wallet(value) {
  if (!value) return {currency: "PEN", availableMinor: 0, heldMinor: 0, version: 0};
  if (value.currency !== "PEN" || ![value.availableMinor, value.heldMinor, value.version].every(money)) throw new Error("Saldo inconsistente; revisión requerida.");
  return {...value};
}
function add(a, b) {
  const result = a + b;
  if (!money(result)) throw new Error("Importe fuera de rango.");
  return result;
}

// Funding is provided by the server: an immutable, reconciled snapshot for the
// currently booked session. A processed receipt or screenshot is not funding.
function buildCreditQuote({appointment, funding, newPriceMinor, creditWallet, now, slotId, rateId, rateVersion}) {
  const penalty = assessPatientReschedulePenalty(appointment, {actorMode: "patient", now});
  if (!["penalty", "no_penalty"].includes(penalty.status) ||
      appointment?.paymentStatus !== "confirmed" ||
      funding?.status !== "confirmed" || funding.appointmentId !== appointment.id ||
      funding.patientUid !== appointment.pacienteUid ||
      funding.currency !== "PEN" || appointment.paymentSnapshot?.currency !== "PEN" ||
      funding.amountMinor !== appointment.paymentSnapshot?.amountMinor ||
      !money(funding.amountMinor) || funding.amountMinor <= 0 ||
      funding.consumedBy || funding.refundPending ||
      !money(newPriceMinor) || newPriceMinor <= 0 ||
      typeof funding.id !== "string" || !funding.id ||
      !slotId || !rateId || rateVersion == null) return {status: "manual_review"};
  const w = wallet(creditWallet);
  const originalCreditMinor = funding.amountMinor - penalty.amountMinor;
  const appliedOriginalMinor = Math.min(newPriceMinor, originalCreditMinor);
  const remaining = newPriceMinor - appliedOriginalMinor;
  const appliedWalletMinor = Math.min(remaining, w.availableMinor);
  const dueMinor = remaining - appliedWalletMinor;
  const extraCreditMinor = originalCreditMinor - appliedOriginalMinor;
  const quote = {status: "preview", currency: "PEN", originalPaidMinor: funding.amountMinor,
    penaltyMinor: penalty.amountMinor, penaltyPercent: penalty.percent, originalCreditMinor,
    newPriceMinor, appliedOriginalMinor, appliedWalletMinor, extraCreditMinor, dueMinor,
    walletVersion: w.version, fundingId: funding.id, appointmentId: appointment.id,
    appointmentVersion: appointment.version || 1, slotId, rateId, rateVersion};
  return {...quote, quoteId: fingerprint(quote)};
}

function assertQuote(q) {
  if (q?.status !== "preview" || q.currency !== "PEN" ||
    ![q.originalPaidMinor, q.penaltyMinor, q.originalCreditMinor, q.newPriceMinor, q.appliedOriginalMinor,
      q.appliedWalletMinor, q.extraCreditMinor, q.dueMinor, q.walletVersion].every(money) ||
    q.originalPaidMinor <= 0 || q.newPriceMinor <= 0 ||
    add(q.penaltyMinor, q.originalCreditMinor) !== q.originalPaidMinor ||
    add(q.appliedOriginalMinor, q.extraCreditMinor) !== q.originalCreditMinor ||
    add(add(q.appliedOriginalMinor, q.appliedWalletMinor), q.dueMinor) !== q.newPriceMinor ||
    fingerprint(Object.fromEntries(Object.entries(q).filter(([key]) => key !== "quoteId"))) !== q.quoteId) throw new Error("Cotización inválida.");
}
function reserveWallet(initial, q) {
  assertQuote(q);
  const w = wallet(initial);
  if (w.version !== q.walletVersion || w.availableMinor < q.appliedWalletMinor) throw new Error("Saldo cambió; cotiza nuevamente.");
  return {...w, availableMinor: w.availableMinor - q.appliedWalletMinor, heldMinor: add(w.heldMinor, q.appliedWalletMinor), version: add(w.version, 1)};
}
function resolveWallet(initial, q, confirm) {
  assertQuote(q);
  const w = wallet(initial);
  if (w.heldMinor < q.appliedWalletMinor) throw new Error("Reserva de saldo inconsistente; revisión requerida.");
  const availableMinor = add(w.availableMinor, confirm ? q.extraCreditMinor : q.appliedWalletMinor);
  return {...w, availableMinor, heldMinor: w.heldMinor - q.appliedWalletMinor, version: add(w.version, 1)};
}

// Proportional fee attribution is a proposal, not an authorized final payout.
// Fee must come from a reconciled original receipt, not a simulated % estimate.
function penaltyAccounting(q, originalFeeMinor, therapistId) {
  assertQuote(q);
  if (!therapistId) throw new Error("Falta profesional de la cita original.");
  if (!money(originalFeeMinor) || originalFeeMinor > q.originalPaidMinor) {
    return {therapistId, grossMinor: q.penaltyMinor, platformMinor: 0, status: "fee_review"};
  }
  const attributedFeeMinor = Number(BigInt(originalFeeMinor) * BigInt(q.penaltyMinor) / BigInt(q.originalPaidMinor));
  return {therapistId, grossMinor: q.penaltyMinor, attributedFeeMinor, platformMinor: 0,
    proposedNetMinor: q.penaltyMinor - attributedFeeMinor, status: "fee_allocation_review"};
}

// This classifier receives a payment retrieved from the provider API, never an
// untrusted browser result. A unique receipt registry must still be checked
// inside the transaction before consuming funds.
function classifyVerifiedPayment({payment, operation, config, now, receiptOwner}) {
  assertQuote(operation.quote);
  return classifyCreditDifference({payment, operation, config, now, receiptOwner, dueMinor: operation.quote.dueMinor});
}
function classifyCreditDifference({payment, operation, config, now, receiptOwner, dueMinor}) {
  if (!money(dueMinor) || dueMinor <= 0) return {action: "review", reason: "unexpected_zero_due_payment"};
  const error = validatePayment(payment, {...operation, amountMinor: dueMinor, currency: "PEN"}, config);
  if (error) return {action: "review", reason: error};
  const paymentId = String(payment.id);
  if (receiptOwner && receiptOwner !== operation.id) return {action: "review", reason: "receipt_reused"};
  if (operation.paymentId && operation.paymentId !== paymentId) return {action: "review", reason: "duplicate_payment"};
  if (["charged_back", "refunded"].includes(payment.status) ||
      (payment.status === "approved" && Number(payment.transaction_amount_refunded) > 0)) {
    return {action: "review", reason: "refund_or_chargeback"};
  }
  if (operation.status === "confirmed" && operation.paymentId === paymentId && payment.status === "approved") return {action: "unchanged"};
  if (["rejected", "cancelled"].includes(payment.status) && operation.status === "awaiting_payment") return {action: "release"};
  if (payment.status !== "approved") return {action: "pending"};
  const paidAt = Date.parse(payment.date_approved || "");
  if (operation.status !== "awaiting_payment" || !Number.isFinite(paidAt) || !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(operation.expiresAtMs) || paidAt > operation.expiresAtMs || now > operation.expiresAtMs) return {action: "review", reason: "late_or_closed_payment"};
  return {action: "confirm", paymentId, receivedMinor: amountMinor(payment.transaction_amount)};
}

// For future sessions a patient's credit is not bound to a therapist. The
// existing booking quote binds therapist, availability, policy and tariff;
// this extra fingerprint includes the owner's available credit and version.
function quoteNewBookingCredit(baseQuote, initial, uid) {
  const w = wallet(initial);
  if (!w.availableMinor) return baseQuote;
  if (!uid || baseQuote.currency !== "PEN" || !money(baseQuote.amountMinor) || baseQuote.amountMinor <= 0) throw new Error("Cotización inválida.");
  const appliedWalletMinor = Math.min(baseQuote.amountMinor, w.availableMinor);
  const credit = {appliedWalletMinor, dueMinor: baseQuote.amountMinor-appliedWalletMinor, walletVersion: w.version};
  return {...baseQuote, creditDemo: credit, quoteId: fingerprint({baseQuoteId: baseQuote.quoteId, uid, credit})};
}
function holdNewBookingCredit(initial, quote) {
  const spent=spendNewBookingCredit(initial, quote);
  return {...spent, heldMinor: add(spent.heldMinor, quote.creditDemo.appliedWalletMinor)};
}
function settleNewBookingWallet(initial, quote, confirmed) {
  const w=wallet(initial); const c=quote.creditDemo;
  if (!c || !money(c.appliedWalletMinor) || w.heldMinor<c.appliedWalletMinor) throw new Error("Retención de saldo inconsistente.");
  return {...w, heldMinor: w.heldMinor-c.appliedWalletMinor,
    availableMinor: confirmed?w.availableMinor:add(w.availableMinor, c.appliedWalletMinor), version: add(w.version, 1)};
}
function spendNewBookingCredit(initial, quote) {
  const w=wallet(initial); const c=quote.creditDemo;
  if (!c || !money(c.appliedWalletMinor) || !money(c.dueMinor) || c.walletVersion!==w.version ||
      c.appliedWalletMinor>w.availableMinor || add(c.appliedWalletMinor, c.dueMinor)!==quote.amountMinor) throw new Error("Saldo cambió; cotiza nuevamente.");
  return {...w, availableMinor: w.availableMinor-c.appliedWalletMinor, version: add(w.version, 1)};
}

module.exports = {rescheduleCreditEnabled, buildCreditQuote, assertQuote, reserveWallet, resolveWallet, penaltyAccounting, classifyVerifiedPayment, classifyCreditDifference, quoteNewBookingCredit, spendNewBookingCredit, holdNewBookingCredit, settleNewBookingWallet};
