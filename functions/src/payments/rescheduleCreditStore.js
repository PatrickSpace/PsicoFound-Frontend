/* eslint-disable max-len */
const {rescheduleCreditEnabled, assertQuote, reserveWallet, resolveWallet, penaltyAccounting, classifyVerifiedPayment} = require("./rescheduleCredit");

// Demo-only transaction primitives. These collections are server-only and
// intentionally separate from active payments until the appointment and
// obligation adapters are ready. All external calls are made outside Firestore
// callbacks. The provider's own verified payment object is the sole input to
// settlement. No callable or scheduled job exposes this incomplete adapter.
function guard(env) {
  if (!rescheduleCreditEnabled(env)) throw new Error("Flujo de crédito aislado no habilitado.");
}
function id(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,120}$/.test(value)) throw new Error("Identificador inválido.");
  return value;
}
function refs(db, uid, attemptId, fundingId, slotId) {
  return {
    wallet: db.doc("reschedule_credit_demo_wallets/" + id(uid)),
    attempt: db.doc("reschedule_credit_demo_attempts/" + id(attemptId)),
    funding: db.doc("reschedule_credit_demo_fundings/" + id(fundingId)),
    slot: db.doc("reschedule_credit_demo_slots/" + id(slotId)),
    penalty: db.doc("reschedule_credit_demo_penalties/" + id(attemptId)),
    nextFunding: db.doc("reschedule_credit_demo_fundings/" + id(attemptId)),
  };
}
async function prepareCreditAttempt(db, {uid, operationId, quote, now, expiresAtMs, originalTherapistId}, env = process.env) {
  guard(env);
  assertQuote(quote);
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(expiresAtMs) || expiresAtMs <= now ||
      expiresAtMs > now + 600000 || !originalTherapistId || operationId === quote.fundingId) throw new Error("Intento inválido.");
  const r = refs(db, uid, operationId, quote.fundingId, quote.slotId);
  return db.runTransaction(async (tx) => {
    const prior = (await tx.get(r.attempt)).data();
    if (prior) {
      if (prior.uid !== uid || prior.quote.quoteId !== quote.quoteId) throw new Error("Reintento no corresponde.");
      return prior;
    }
    const funding = (await tx.get(r.funding)).data();
    const slot = (await tx.get(r.slot)).data();
    const initial = (await tx.get(r.wallet)).data();
    if (!funding || funding.patientUid !== uid || funding.appointmentId !== quote.appointmentId ||
      funding.amountMinor !== quote.originalPaidMinor || funding.currency !== "PEN" ||
      funding.status !== "confirmed" || funding.consumedBy || funding.heldBy || funding.refundPending ||
      funding.therapistId !== originalTherapistId || slot?.status !== "available") throw new Error("Fondos/horario no disponibles.");
    const next = reserveWallet(initial, quote);
    const op = {id: operationId, uid, quote, originalTherapistId, status: "awaiting_payment", expiresAtMs};
    tx.create(r.attempt, op);
    tx.set(r.wallet, next);
    tx.update(r.funding, {heldBy: operationId});
    tx.update(r.slot, {status: "held", heldBy: operationId});
    return op;
  });
}

async function settleCreditAttempt(db, {uid, operationId, action, payment, config, now}, env = process.env) {
  guard(env);
  const attemptRef = db.doc("reschedule_credit_demo_attempts/" + id(operationId));
  return db.runTransaction(async (tx) => {
    const op = (await tx.get(attemptRef)).data();
    if (!op || op.uid !== uid) throw new Error("Intento no disponible.");
    const r = refs(db, uid, operationId, op.quote.fundingId, op.quote.slotId);
    const w = (await tx.get(r.wallet)).data();
    const funding = (await tx.get(r.funding)).data();
    const slot = (await tx.get(r.slot)).data();
    let result;
    let receiptRef;
    if (action === "verified_payment") {
      if (!/^\d+$/.test(String(payment?.id))) return {action: "review", reason: "invalid_payment_id"};
      receiptRef = db.doc("reschedule_credit_demo_receipts/" + String(payment.id));
      const receipt = (await tx.get(receiptRef)).data();
      result = classifyVerifiedPayment({payment, operation: op, config, now, receiptOwner: receipt?.operationId});
      if (result.action === "confirm" && receipt) result = {action: "review", reason: "receipt_already_used"};
    } else if (action === "expire" && now >= op.expiresAtMs) {
      result = {action: "release"};
    } else if (action === "abandon" && !op.paymentId) {
      result = {action: "release"};
    } else if (action === "zero_due" && op.quote.dueMinor === 0 && now < op.expiresAtMs) {
      result = {action: "confirm", receivedMinor: 0};
    } else {
      result = {action: "review", reason: "unsupported_action"};
    }
    if (result.action === "pending" || result.action === "unchanged") return result;
    // Never release a completed or already-released transaction twice.
    if (op.status !== "awaiting_payment") {
      if (result.action === "review") tx.set(db.doc("reschedule_credit_demo_review/" + operationId), {reason: result.reason, operationId});
      return result.action === "review" ? result : {action: "unchanged"};
    }
    if (funding?.heldBy !== operationId || slot?.heldBy !== operationId || slot.status !== "held") {
      tx.set(db.doc("reschedule_credit_demo_review/" + operationId), {reason: "hold_inconsistent", operationId});
      return {action: "review", reason: "hold_inconsistent"};
    }
    // Manual review preserves funding ownership (no automatic refund/capture).
    if (result.action === "review") {
      tx.set(db.doc("reschedule_credit_demo_review/" + operationId), {reason: result.reason, operationId});
      return result;
    }
    const confirmed = result.action === "confirm";
    tx.set(r.wallet, resolveWallet(w, op.quote, confirmed));
    tx.update(r.funding, {heldBy: "", ...(confirmed ? {consumedBy: operationId}: {})});
    tx.update(r.slot, {status: confirmed ? "booked" : "available", heldBy: ""});
    tx.update(r.attempt, {status: confirmed ? "confirmed" : "released", ...(result.paymentId ? {paymentId: result.paymentId}:{}), completedAtMs: now});
    if (confirmed) {
      if (receiptRef) tx.create(receiptRef, {operationId});
      // This is an accounting reservation snapshot, not a transfer or final fee.
      tx.create(r.penalty, penaltyAccounting(op.quote, funding.feeMinor, op.originalTherapistId));
      tx.create(r.nextFunding, {id: operationId, appointmentId: op.quote.appointmentId,
        patientUid: uid, therapistId: slot.therapistId || op.originalTherapistId, currency: "PEN",
        amountMinor: op.quote.newPriceMinor, status: "confirmed", feeReview: true,
        externalPaidMinor: result.receivedMinor || 0});
    }
    return result;
  });
}

module.exports = {prepareCreditAttempt, settleCreditAttempt};
