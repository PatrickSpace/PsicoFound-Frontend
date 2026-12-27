/* eslint-disable max-len */
const {requirePatientAccess} = require("../accounts/accessPolicy");
const {requireFormalizationPublication} = require("../onboarding/formalization37Agreement");
const {assertReceptionAllowed, commercialRateReady, usableSlots} = require("../onboarding/professionalSetup");
const {assertFutureSlot} = require("../appointments/appointmentDomain");
const {assertClosureBookingAllowed, localClosure23Enabled} = require("../appointments/closure23Gate");
const {wallParts, DEFAULT_TIME_ZONE} = require("../appointments/schedulePolicy.mjs");
const firestoreAdmin = require("firebase-admin/firestore");
const {commercialPolicy, snapshotPolicy, fingerprint} = require("./commercialPolicy");
const {isOpenAppointment, replaceAppointmentSummary} = require("../appointments/appointmentDomain");
const {FieldValue} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {requireDocumentId} = require("./paymentRates");
const {readStartNewTherapyIntent, activeTherapiesQuery} = require("../therapy/activeTherapyLimit");
const {EXPLORATION, explorationEnabled, bookingStage} = require("../therapy/explorationStage");
const {bookingOffersRef, offerForSlot} = require("./bookingOffers");
const {automationConfig} = require("./mercadoPago");
const {rescheduleCreditEnabled,quoteNewBookingCredit} = require("./rescheduleCredit");
const {reschedulePreviewEnabled}=require("./reschedulePenalty");

function requireAuth(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  return request.auth;
}

function roles(user = {}) {
  return [...(Array.isArray(user.roles) ? user.roles : []), user.rol, user.role]
      .filter(Boolean).map((item) => item.toString().trim().toLowerCase());
}

function isAdmin(user) {
  return roles(user).some((item) => ["admin", "psicofound-admin"].includes(item));
}

function cleanText(value, max = 600, required = false) {
  const result = typeof value === "string" ? value.trim() : "";
  if ((required && !result) || result.length > max) {
    throw new HttpsError("invalid-argument", "Revisa los datos ingresados.");
  }
  return result;
}

function quoteFromRate(therapistId, therapist, rateId, rate, policy = commercialPolicy(), booking = null, stageContext = null) {
  const paymentAutomation = automationConfig();
  if (rate.isTest && policy.status !== "synthetic") {
    throw new HttpsError("failed-precondition", "Las tarifas de prueba no están disponibles para reservas comerciales.");
  }
  return {
    quoteId: fingerprint({therapistId, rateId, rate, selectionVersion: therapist.paymentRateSelectionVersion || 0, policy, paymentAutomation, ...(booking ? {booking} : {}), ...(stageContext ? {stageContext} : {})}),
    commercialPolicy: policy,
    therapistId,
    ...(stageContext ? {sessionStage: stageContext.stage} : {}),
    rateId,
    rateVersion: rate.version,
    selectionVersion: therapist.paymentRateSelectionVersion || 0,
    name: rate.name,
    amountMinor: rate.amountMinor,
    currency: rate.currency,
    paymentUrl: rate.paymentUrl,
    isTest: Boolean(rate.isTest),
    platformPercent: rate.platformPercent,
    psychologistPercent: rate.psychologistPercent,
    reconciliation: paymentAutomation ? "automatic" : "manual",
    providerAccountId: paymentAutomation?.collectorId || "", providerMode: paymentAutomation?.mode || "",
    provider: "mercado_pago",
    conditions: {
      providerReceiptIsNotFiscalDocument: true,
      openingLinkDoesNotConfirmPayment: true,
      refundRequiresAdministrativeReview: true,
      expirationPolicyConfigured: true,
      holdMinutes: policy.holdMinutes,
      submittedExpiration: policy.submittedExpiration,
      patientCancellationCutoffMinutes: policy.patientCancellationCutoffMinutes,
      patientRescheduleCutoffMinutes: policy.patientRescheduleCutoffMinutes,
    },
  };
}

const PAYMENT_TRANSITIONS = Object.freeze({
  pending: ["rejected"],
  submitted: ["confirmed", "rejected"],
  refund_review: ["refunded", "confirmed"],
});

function assertPaymentTransition(currentStatus, nextStatus) {
  if (!(PAYMENT_TRANSITIONS[currentStatus] || []).includes(nextStatus)) {
    throw new HttpsError(
        "failed-precondition",
        "Ese cambio de estado no está permitido.",
    );
  }
  return nextStatus;
}

async function loadAppointmentContext(transaction, db, operation) {
  if (!operation.appointmentId) return null;
  const appointmentRef = db.doc(`citas/${operation.appointmentId}`);
  const appointmentSnapshot = await transaction.get(appointmentRef);
  if (!appointmentSnapshot.exists) return null;
  const appointment = appointmentSnapshot.data();
  if (!appointment.terapiaId) return {appointmentRef, appointment, therapyRef: null, therapy: null};
  const therapyRef = db.doc(`terapias/${appointment.terapiaId}`);
  const therapySnapshot = await transaction.get(therapyRef);
  return {
    appointmentRef,
    appointment,
    therapyRef,
    therapy: therapySnapshot.exists ? therapySnapshot.data() : null,
  };
}

function syncAppointmentPaymentStatus(transaction, context, nextStatus, now) {
  if (!context) return;
  transaction.update(context.appointmentRef, {
    paymentStatus: nextStatus,
    updatedAt: now,
  });
  if (!context.therapyRef || !context.therapy) return;
  const citas = Array.isArray(context.therapy.citas) ? context.therapy.citas : [];
  transaction.update(context.therapyRef, {
    citas: citas.map((item) =>
      (item.citaId || item.id) === context.appointmentRef.id ?
        {...item, paymentStatus: nextStatus} : item),
    updatedAt: now,
  });
}

function quoteStageContext(therapy, therapyId) {
  return explorationEnabled() || therapy?.etapaTerapeutica ?
    {stage: bookingStage(therapy), therapyId: therapyId || ""} : null;
}

async function resolveBookingQuote(db, read, therapistId, therapist, slot, slotId, stageContext = null) {
  const offer = slot?.bookingOfferKey ?
    offerForSlot((await read(bookingOffersRef(db, therapistId))).data(), slot, stageContext?.stage) : null;
  if (stageContext?.stage === EXPLORATION && !offer) {
    throw new HttpsError("failed-precondition", "Elige un horario que tenga una tarifa exploratoria configurada.");
  }
  const selectedRate = offer?.rateId || therapist.paymentRateId;
  if (!selectedRate) {
    throw new HttpsError("failed-precondition", "El profesional todavía no tiene una tarifa activa para reservar.");
  }
  const rateId = requireDocumentId(selectedRate);
  const rate = (await read(db.doc(`payment_rates/${rateId}`))).data();
  if (!rate || rate.active !== true) {
    throw new HttpsError("failed-precondition", "La tarifa dejó de estar disponible. Solicita una nueva cotización.");
  }
  if ((offer || therapist.setupVersion === 1) && !commercialRateReady(rate)) {
    throw new HttpsError("failed-precondition", "La tarifa no está disponible para atención comercial.");
  }
  const booking = offer ? {slotId, key: offer.key, version: offer.version, location: offer.location, modality: slot.modality} : null;
  return quoteFromRate(therapistId, therapist, rateId, rate, undefined, booking, stageContext);
}

async function getBookingQuote(request) {
  await requirePatientAccess(request);
  const therapistId = requireDocumentId(request.data && request.data.therapistId);
  const db = firestoreAdmin.getFirestore();
  const therapist = (await db.doc(`therapists/${therapistId}`).get()).data();
  await requireFormalizationPublication(db, (ref) => ref.get(), therapist);
  assertReceptionAllowed(therapist);
  if (!therapist || therapist.activo === false) {
    throw new HttpsError("failed-precondition", "El profesional no está disponible.");
  }
  if (therapist.setupVersion === 1) {
    const owner = (await db.doc(`users/${therapist.uid}`).get()).data();
    if (!owner || owner.accountStatus === "suspended") {
      throw new HttpsError("failed-precondition", "El profesional necesita actualizar su tarifa o disponibilidad.");
    }
    if (!request.data.availabilitySlotId) {
      const slots = await db.collection("therapist_availability").where("therapistId", "==", therapistId).get();
      if (!usableSlots(therapist, slots.docs.map((item) => item.data())).length) throw new HttpsError("failed-precondition", "El profesional necesita abrir nuevos horarios.");
    }
  }
  const id = request.data.availabilitySlotId ? requireDocumentId(request.data.availabilitySlotId) : null;
  let slot;
  let schedule;
  if (id) {
    slot = (await db.doc(`therapist_availability/${id}`).get()).data();
    if (!slot || slot.status !== "available" || slot.therapistId !== therapistId) {
      throw new HttpsError("failed-precondition", "El horario ya no está disponible.");
    }
    if (therapist.setupVersion === 1 && !usableSlots(therapist, [slot]).length) {
      throw new HttpsError("failed-precondition", "El horario no corresponde a la modalidad disponible.");
    }
    try {
      const {start} = assertFutureSlot(slot);
      schedule = {...wallParts(start), timeZone: DEFAULT_TIME_ZONE, startAtIso: start.toISOString()};
    } catch (error) {
      throw new HttpsError("failed-precondition", error.message);
    }
  }
  const therapyId = request.data.therapyId ? requireDocumentId(request.data.therapyId) : "";
  const startNewTherapy = readStartNewTherapyIntent(request.data.startNewTherapy, therapyId);
  let therapySnapshot;
  if (therapyId) {
    therapySnapshot = await db.doc(`terapias/${therapyId}`).get();
    const therapy = therapySnapshot.data();
    if (!therapy || therapy.pacienteUid !== request.auth.uid ||
        therapy.terapeutaId !== therapistId || therapy.estado !== "activo") {
      throw new HttpsError("permission-denied", "Esta terapia no está disponible para tu reserva.");
    }
  } else if (!startNewTherapy && (explorationEnabled() || localClosure23Enabled())) {
    const active = await activeTherapiesQuery(db, request.auth.uid, 2).get();
    if (active.docs.length > 1) throw new HttpsError("failed-precondition", "Selecciona la terapia para la que quieres reservar.");
    therapySnapshot = active.docs[0];
    if (therapySnapshot && therapySnapshot.data().terapeutaId !== therapistId) {
      throw new HttpsError("failed-precondition", "El profesional no corresponde a tu terapia activa.");
    }
  }
  await assertClosureBookingAllowed(db, (ref) => ref.get(), therapySnapshot?.id);
  const stageContext = quoteStageContext(therapySnapshot?.data(), therapySnapshot?.id);
  let quote = await resolveBookingQuote(db, (ref) => ref.get(), therapistId, therapist, slot, id, stageContext);
  if (rescheduleCreditEnabled() && reschedulePreviewEnabled()) {
    const wallet = (await db.doc(`reschedule_credit_demo_wallets/${request.auth.uid}`).get()).data();
    quote = quoteNewBookingCredit(quote,wallet,request.auth.uid);
  }
  if (schedule) quote.schedule = schedule;
  if (startNewTherapy) quote.startNewTherapySupported = true;
  return quote;
}

async function markPaymentSubmitted(request) {
  const auth = requireAuth(request);
  const operationId = requireDocumentId(request.data && request.data.operationId);
  const db = firestoreAdmin.getFirestore();
  const ref = db.doc(`payment_operations/${operationId}`);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const operation = snapshot.data();
    if (!operation || operation.patientUid !== auth.uid) {
      throw new HttpsError("permission-denied", "La operación no te pertenece.");
    }
    if (operation.reconciliation === "automatic") throw new HttpsError("failed-precondition", "El proveedor confirmará tu pago automáticamente.");
    if (operation.status === "submitted") return {operationId, status: "submitted"};
    if (operation.status !== "pending") {
      throw new HttpsError("failed-precondition", "La operación ya no admite este cambio.");
    }
    snapshotPolicy(operation.rateSnapshot?.commercialPolicy);
    const deadline = typeof operation.expiresAt?.toMillis === "function" ? operation.expiresAt.toMillis() : NaN;
    if (!Number.isFinite(deadline) || deadline <= Date.now()) {
      throw new HttpsError("failed-precondition", "El plazo de pago terminó. Solicita revisión si ya pagaste.");
    }
    const appointmentContext = await loadAppointmentContext(transaction, db, operation);
    await assertClosureBookingAllowed(db, (ref) => transaction.get(ref),
        appointmentContext?.therapyRef?.id ?? operation.therapyId);
    const now = FieldValue.serverTimestamp();
    transaction.update(ref, {
      status: "submitted",
      submittedAt: now,
      updatedAt: now,
    });
    syncAppointmentPaymentStatus(transaction, appointmentContext, "submitted", now);
    return {operationId, status: "submitted"};
  });
}

async function requestPaymentRefundReview(request) {
  const auth = requireAuth(request);
  const data = request.data || {};
  const operationId = requireDocumentId(data.operationId);
  const reason = cleanText(data.reason, 600, true);
  const db = firestoreAdmin.getFirestore();
  const ref = db.doc(`payment_operations/${operationId}`);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const operation = snapshot.data();
    if (!operation || operation.patientUid !== auth.uid) {
      throw new HttpsError("permission-denied", "La operación no te pertenece.");
    }
    if (operation.status === "refund_review") {
      return {operationId, status: "refund_review"};
    }
    if (operation.status !== "confirmed") {
      throw new HttpsError(
          "failed-precondition",
          "Solo un pago confirmado puede enviarse a revisión de devolución.",
      );
    }
    const appointmentContext = await loadAppointmentContext(transaction, db, operation);
    const now = FieldValue.serverTimestamp();
    transaction.update(ref, {
      status: "refund_review",
      refundReason: reason,
      refundRequestedAt: now,
      updatedAt: now,
    });
    syncAppointmentPaymentStatus(transaction, appointmentContext, "refund_review", now);
    return {operationId, status: "refund_review"};
  });
}

async function requireOperator(db, auth, transaction) {
  const ref = db.doc(`users/${auth.uid}`);
  const user = (transaction ? await transaction.get(ref) : await ref.get()).data() || {};
  if (!isAdmin(user)) throw new HttpsError("permission-denied", "Acceso solo para conciliación autorizada.");
}
function receiptRef(db, policy, kind, reference) {
  return db.doc(`payment_receipts/${fingerprint({provider: "mercado_pago", merchant: policy.merchantAccount, kind, reference})}`);
}
function paymentEvent(transaction, db, operationId, operation, status, actorUid, now) {
  const id = `payment_${operationId}_${status}`;
  transaction.set(db.doc(`longitudinal_history/${id}`), {
    pacienteUid: operation.patientUid, terapeutaId: operation.therapistId,
    terapiaId: operation.therapyId, sourceId: operationId, sourceType: "payment",
    eventType: `payment_${status}`, title: "Estado de pago actualizado",
    summary: "Actualización del estado de pago.", visibility: "patient",
    createdBy: actorUid, occurredAt: new Date().toISOString(), createdAt: now,
    metadata: {paymentOperationId: operationId, status},
  });
  transaction.set(db.doc(`notifications/${id}`), {
    recipientUid: operation.patientUid, actorUid, type: `payment_${status}`,
    title: "Estado de pago actualizado", message: "Consulta el estado de tu reserva y pago.",
    route: "/sesiones", readAt: null, metadata: {paymentOperationId: operationId, status}, createdAt: now,
  });
}
async function releaseContext(transaction, db, context) {
  if (!context || !context.therapy || !isOpenAppointment(context.appointment.estado)) {
    throw new HttpsError("failed-precondition", "La reserva requiere revisión de consistencia.");
  }
  const slotId = context.appointment.availabilitySlotId;
  return slotId ? await transaction.get(db.doc(`therapist_availability/${requireDocumentId(slotId)}`)) : null;
}
function releaseReservation(transaction, context, slot, status, now) {
  const id = context.appointmentRef.id;
  transaction.update(context.appointmentRef, {
    estado: "cancelada", paymentStatus: status, cancellationReason: `payment_${status}`,
    version: Number(context.appointment.version || 1) + 1, cancelledAt: now, updatedAt: now,
  });
  const old = (context.therapy.citas || []).find((item) => (item.citaId || item.id) === id);
  if (!old) throw new HttpsError("failed-precondition", "Falta la cita en el resumen de terapia.");
  transaction.update(context.therapyRef, {
    citas: replaceAppointmentSummary(context.therapy.citas, id, {...old, estado: "cancelada", paymentStatus: status,
      version: Number(context.appointment.version || 1) + 1}), updatedAt: now,
  });
  if (slot?.exists && slot.data().appointmentId === id) {
    transaction.update(slot.ref, {status: "available", bookedBy: "", appointmentId: "", updatedAt: now});
  }
}

// Shared transaction for the scheduler and the explicit administrator command.
async function expireOperation(db, operationId, actorUid = "system:expiry", note = "Vencimiento automático") {
  return db.runTransaction(async (transaction) => {
    if (!actorUid.startsWith("system:")) await requireOperator(db, {uid: actorUid}, transaction);
    const ref = db.doc(`payment_operations/${operationId}`);
    const operation = (await transaction.get(ref)).data();
    if (!operation) throw new HttpsError("not-found", "La operación no existe.");
    if (operation.status === "expired") return {operationId, status: "expired"};
    const policy = snapshotPolicy(operation.rateSnapshot?.commercialPolicy);
    if (!(operation.status === "pending" || operation.status === "submitted" && policy.submittedExpiration === "expire")) {
      return {operationId, status: operation.status, skipped: true};
    }
    const deadline = operation.expiresAt?.toMillis?.();
    if (!Number.isFinite(deadline) || deadline > Date.now()) return {operationId, status: operation.status, skipped: true};
    const context = await loadAppointmentContext(transaction, db, operation);
    const slot = await releaseContext(transaction, db, context);
    const now = FieldValue.serverTimestamp();
    transaction.create(db.collection("payment_audit").doc(), {operationId, actorUid, previousStatus: operation.status, status: "expired", note, createdAt: now});
    transaction.update(ref, {status: "expired", expiredAt: now, expiredBy: actorUid, updatedAt: now});
    releaseReservation(transaction, context, slot, "expired", now);
    paymentEvent(transaction, db, operationId, operation, "expired", actorUid, now);
    return {operationId, status: "expired"};
  });
}

module.exports = {
  assertPaymentTransition,
  getBookingQuote,
  markPaymentSubmitted,
  quoteFromRate,
  resolveBookingQuote,
  quoteStageContext,
  requestPaymentRefundReview,
  expireOperation,
  requireOperator,
  loadAppointmentContext,
  syncAppointmentPaymentStatus,
  releaseContext,
  releaseReservation,
  receiptRef,
  paymentEvent,
};
