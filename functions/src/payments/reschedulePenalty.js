/* eslint-disable max-len */
const {resolveSchedule} = require("../appointments/schedulePolicy.mjs");
const {normalizeModality} = require("../matching/modality");

const RESCHEDULE_PENALTY_POLICY = Object.freeze({
  version: "reschedule-penalty-v1",
  remoto: Object.freeze({minutes: 24 * 60, percent: 30}),
  presencial: Object.freeze({minutes: 48 * 60, percent: 100}),
});

// Calculation only: no state transitions, payment calls, refunds or capture.
function assessPatientReschedulePenalty(appointment, {actorMode, now} = {}) {
  const base = {version: RESCHEDULE_PENALTY_POLICY.version};
  if (actorMode !== "patient") return {...base, status: "not_applicable", reason: "not_patient_reschedule"};
  if (!appointment?.paymentOperationId) return {...base, status: "not_applicable", reason: "not_commercial"};
  const modality = normalizeModality(appointment.modalidad);
  const rule = Object.hasOwn(RESCHEDULE_PENALTY_POLICY, modality) && modality !== "version" ?
    RESCHEDULE_PENALTY_POLICY[modality] : null;
  const start = resolveSchedule(appointment).start;
  if (!rule || !start || !Number.isSafeInteger(now) || start.getTime() <= now) {
    return {...base, status: "manual_review", reason: "unsupported_schedule_or_modality"};
  }
  const remainingMs = start.getTime() - now;
  const common = {...base, modality, cutoffMinutes: rule.minutes};
  if (remainingMs >= rule.minutes * 60_000) return {...common, status: "no_penalty", percent: 0, amountMinor: 0};
  const {amountMinor, currency} = appointment.paymentSnapshot || {};
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || currency !== "PEN") {
    return {...common, status: "manual_review", reason: "missing_original_price"};
  }
  // Do not round a penalty up to a higher cent.
  return {...common, status: "penalty", percent: rule.percent,
    amountMinor: Number((BigInt(amountMinor) * BigInt(rule.percent)) / 100n),
    baseAmountMinor: amountMinor, currency};
}

// First version only supports moving the same paid booking at its frozen price.
// A pending, refunded or mismatched payment must never create spending credit.
function quotePaidReschedule(appointment, payment, now) {
  const penalty = assessPatientReschedulePenalty(appointment, {actorMode: "patient", now});
  if (!["penalty", "no_penalty"].includes(penalty.status)) return {status: "manual_review"};
  const {amountMinor, currency} = appointment.paymentSnapshot || {};
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || currency !== "PEN" ||
      appointment.paymentStatus !== "confirmed" || payment?.status !== "confirmed" ||
      typeof payment.paymentReference !== "string" || !payment.paymentReference.trim() ||
      payment.appointmentId !== appointment.id || payment.patientUid !== appointment.pacienteUid ||
      payment.amountMinor !== amountMinor || payment.currency !== currency) return {status: "manual_review"};
  const creditMinor = amountMinor - penalty.amountMinor;
  return {
    status: "preview",
    currency,
    originalPaidMinor: amountMinor,
    newPriceMinor: amountMinor,
    penaltyMinor: penalty.amountMinor,
    penaltyPercent: penalty.percent,
    creditMinor,
    dueMinor: amountMinor - creditMinor,
  };
}

function reschedulePreviewEnabled(env = process.env) {
  return env.ENABLE_RESCHEDULE_PENALTY_PREVIEW === "true" &&
    env.FUNCTIONS_EMULATOR === "true" && (env.GCLOUD_PROJECT || "").startsWith("demo-");
}

module.exports = {RESCHEDULE_PENALTY_POLICY, assessPatientReschedulePenalty, quotePaidReschedule, reschedulePreviewEnabled};
