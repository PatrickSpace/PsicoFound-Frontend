const {quotePaidReschedule} = require("./reschedulePenalty");

// The caller must supply the reconciled historical payment and original fee.
// This calculation never reserves credit, transitions a booking or issues money.
function quotePrivacy17Cancellation({
  appointment, originalPayment, originalFeeMinor, cancelledBy, now,
}) {
  const pending = {status: "payment_unverifiable"};
  if (!["patient", "psychologist"].includes(cancelledBy) ||
      !appointment?.terapeutaId || !appointment.paymentOperationId ||
      appointment.paymentOperationId !== originalPayment?.id ||
      appointment.terapeutaId !== originalPayment.therapistId) return pending;

  const quote = quotePaidReschedule(appointment, originalPayment, now);
  if (quote.status !== "preview") return pending;
  const {originalPaidMinor, currency} = quote;
  const penaltyMinor = cancelledBy === "patient" ? quote.penaltyMinor : 0;
  if (penaltyMinor > 0 && (!Number.isSafeInteger(originalFeeMinor) ||
      originalFeeMinor < 0 || originalFeeMinor > originalPaidMinor)) return pending;
  const gatewayFeeOnPenaltyMinor = penaltyMinor === 0 ? 0 : Number(
      BigInt(originalFeeMinor) * BigInt(penaltyMinor) / BigInt(originalPaidMinor),
  );
  return {
    status: "review_required", currency, originalPaidMinor, penaltyMinor,
    gatewayFeeOnPenaltyMinor, platformMinor: 0,
    professionalNetMinor: penaltyMinor - gatewayFeeOnPenaltyMinor,
    refundMinor: originalPaidMinor - penaltyMinor,
    originalPaymentId: originalPayment.id,
    originalTherapistId: appointment.terapeutaId,
  };
}

module.exports = {quotePrivacy17Cancellation};
