const {syncSessionBudgetQA} = require("../lumis/sessionBudget");
const {stopDiaryReminder} = require("../notifications/diaryReminder28");
const {enforcePrivacyBooking} = require("../accounts/privacy17Gate");
/* eslint-disable max-len */
const {registerFormalization37Qa} = require("../onboarding/formalization37Qa");
const {requireFormalizationBooking, requireCare37} = require("../onboarding/formalization37Agreement");
const {assertReceptionAllowed, usableSlots} = require("../onboarding/professionalSetup");
const firestoreAdmin = require("firebase-admin/firestore");
const {FieldValue, Timestamp} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {
  assertFutureSlot,
  assertTransition,
  isOpenAppointment,
  normalizeStatus,
  replaceAppointmentSummary,
  zonedDateTimeToDate,
} = require("./appointmentDomain");
const {requirePatientTerms35} = require("../accounts/patientTerms35");
const {requireInformedConsent35Qa} = require("../accounts/informedConsent35Qa");
const {requirePatientIdentity36} = require("../accounts/patientIdentity36");
const {requirePatientAccess, requirePatientRole} = require("../accounts/accessPolicy");
const {assertCommercialChange, fingerprint} = require("../payments/commercialPolicy");
const {quotePaidReschedule, reschedulePreviewEnabled, rescheduleQuoteId, reschedulePenaltyObligation} = require("../payments/reschedulePenalty");
const {rescheduleCreditEnabled, buildCreditQuote, reserveWallet, resolveWallet, penaltyAccounting, quoteNewBookingCredit, spendNewBookingCredit, holdNewBookingCredit, classifyVerifiedPayment} = require("../payments/rescheduleCredit");
const {buildCheckoutPreference} = require("../payments/checkoutPreference");
const {settleNewBookingCredit, collection: NEW_DEMO_BOOKINGS}=require("../payments/newBookingCredit");
const {assertClosureBookingAllowed, closureCollection, localClosure23Enabled} = require("./closure23Gate");
const {attendanceChange, attendanceSnapshot} = require("./attendancePolicy");
const {EXPLORATION, REGULAR, explorationEnabled, assertCanStartRegular} = require("../therapy/explorationStage");
const {resolveBookingQuote, quoteStageContext} = require("../payments/paymentOperationHandlers");
const {readStartNewTherapyIntent, activeTherapiesQuery, assertActiveTherapyCapacity,
  readActiveTherapyGuard, markActiveTherapyAddition} = require("../therapy/activeTherapyLimit");

const {bookingOffersRef, resolveOffer, assertCompatibleBooking} = require("../payments/bookingOffers");
const {normalizeModality, modalityMatches} = require("../matching/modality");

const COLLECTIONS = Object.freeze({
  appointments: "citas",
  therapies: "terapias",
  slots: "therapist_availability",
  operations: "appointment_operations",
});
const {DEFAULT_TIME_ZONE, wallParts, resolveSchedule} = require("./schedulePolicy.mjs");

function assertAgendaZone(data) {
  if (data.timeZone && data.timeZone !== DEFAULT_TIME_ZONE) {
    throw new HttpsError("invalid-argument", "La agenda opera exclusivamente en hora de Lima (America/Lima).");
  }
}

function requireAuth(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  return request.auth;
}

function cleanId(value, label = "identificador") {
  const result = typeof value === "string" ? value.trim() : "";
  if (!result || result.length > 160 || result.includes("/")) {
    throw new HttpsError("invalid-argument", `El ${label} no es válido.`);
  }
  return result;
}

function cleanText(value, max = 1200) {
  const result = typeof value === "string" ? value.trim() : "";
  if (result.length > max) throw new HttpsError("invalid-argument", "El texto es demasiado largo.");
  return result;
}

function cleanMode(value) {
  if (!["patient", "psychologist", "admin"].includes(value)) {
    throw new HttpsError("invalid-argument", "Selecciona una vista válida.");
  }
  return value;
}

function operationRef(db, uid, requestId) {
  const key = cleanId(requestId, "identificador de reintento");
  if (!/^[A-Za-z0-9_-]+$/.test(key)) {
    throw new HttpsError("invalid-argument", "El identificador de reintento no es válido.");
  }
  return db.collection(COLLECTIONS.operations).doc(`${uid}_${key}`);
}

function normalizedRoles(user = {}) {
  return [...(Array.isArray(user.roles) ? user.roles : []), user.rol, user.role]
      .filter(Boolean)
      .map((role) => role.toString().trim().toLowerCase());
}

function hasPsychologistRole(user) {
  return normalizedRoles(user).some((role) =>
    ["psychologist", "psicologo", "psicólogo", "psicóloga"].includes(role));
}

async function authorizeTherapyActor(transaction, db, auth, therapy, requestedMode) {
  const mode = cleanMode(requestedMode);
  const user = (await transaction.get(db.doc(`users/${auth.uid}`))).data() || {};
  if (mode === "admin") {
    throw new HttpsError("permission-denied", "La administración operativa no habilita intervenciones terapéuticas.");
  }
  if (mode === "patient") {
    requirePatientRole(user);
    if (therapy.pacienteUid !== auth.uid) {
      throw new HttpsError("permission-denied", "Esta terapia no te pertenece.");
    }
    return {mode, user};
  }
  const therapistId = cleanId(therapy.terapeutaId, "profesional");
  const therapist = (await transaction.get(db.doc(`therapists/${therapistId}`))).data();
  if (!therapist || therapist.activo === false || therapist.uid !== auth.uid || !hasPsychologistRole(user)) {
    throw new HttpsError("permission-denied", "No estás vinculado como profesional a esta terapia.");
  }
  return {mode, user, therapist};
}

function appointmentSummary(appointment) {
  const schedule = resolveSchedule(appointment);
  return {
    citaId: appointment.id,
    terapiaId: appointment.terapiaId,
    usuarioId: appointment.pacienteUid,
    terapeutaId: appointment.terapeutaId,
    fecha: schedule.date || "",
    hora: schedule.time || "",
    timeZone: DEFAULT_TIME_ZONE,
    startAtIso: schedule.start ? schedule.start.toISOString() : null,
    scheduleStatus: schedule.status,
    estado: appointment.estado,
    notas: appointment.notas || "",
    modalidad: appointment.modalidad || "",
    ubicacion: appointment.ubicacion || "",
    meetingProvider: appointment.meetingProvider || "",
    meetingUrl: appointment.meetingUrl || "",
    availabilitySlotId: appointment.availabilitySlotId || "",
    ...(appointment.bookingOfferKey ? {bookingOfferKey: appointment.bookingOfferKey} : {}),
    ...(appointment.tipoSesion ? {tipoSesion: appointment.tipoSesion} : {}),
    sessionSummary: appointment.sessionSummary || "",
    attendedAt: appointment.attendedAt || null,
    completedAt: appointment.completedAt || null,
    completedBy: appointment.completedBy || "",
    attendanceUpdatedAt: appointment.attendanceUpdatedAt || null,
    cancellationReason: appointment.cancellationReason || "",
    cancellationActorMode: appointment.cancellationActorMode || "",
    rescheduleRequested: appointment.rescheduleRequested === true,
    paymentOperationId: appointment.paymentOperationId || "",
    paymentStatus: appointment.paymentStatus || "",
    paymentSnapshot: appointment.paymentSnapshot || null,
    surveyHistoryConsent: appointment.surveyHistoryConsent === true,
    version: appointment.version || 1,
  };
}

function initialAppointmentId(therapy, nextAppointmentId) {
  if (typeof therapy?.initialAppointmentId === "string" &&
      therapy.initialAppointmentId) {
    return therapy.initialAppointmentId;
  }
  const firstStored = Array.isArray(therapy?.citas) ?
    therapy.citas.find((item) => item && (item.citaId || item.id)) : null;
  return firstStored ? firstStored.citaId || firstStored.id : nextAppointmentId;
}

function setEventAndNotification(transaction, db, options) {
  const {appointment, actorUid, recipientUid, type, title, requestId} = options;
  let {message} = options;
  const schedule = resolveSchedule(appointment);
  message = `${title} · ${schedule.label}${message ? ` · ${message}` : ""}`;
  const now = FieldValue.serverTimestamp();
  const suffix = cleanId(requestId, "identificador de operación");
  transaction.set(db.doc(`longitudinal_history/${appointment.id}_${type}_${suffix}`), {
    pacienteUid: appointment.pacienteUid,
    terapeutaId: appointment.terapeutaId,
    terapeutaNombre: appointment.terapeutaNombre || "",
    terapiaId: appointment.terapiaId,
    sourceId: appointment.id,
    sourceType: "appointment",
    eventType: type,
    title,
    summary: message,
    visibility: "patient",
    createdBy: actorUid,
    occurredAt: new Date().toISOString(),
    metadata: {
      citaId: appointment.id,
      status: appointment.estado,
      fecha: schedule.date || null,
      hora: schedule.time || null,
      timeZone: DEFAULT_TIME_ZONE,
      startAtIso: schedule.start ? schedule.start.toISOString() : null,
      ...(options.attendanceChange ? {attendanceChange: options.attendanceChange} : {}),
    },
    createdAt: now,
  });
  if (recipientUid) {
    transaction.set(db.doc(`notifications/${appointment.id}_${type}_${suffix}`), {
      recipientUid,
      actorUid,
      type,
      title,
      message,
      route: "/sesiones",
      readAt: null,
      dedupeKey: `${appointment.id}:${type}:${appointment.version || 1}`,
      metadata: {
        scheduleLabel: schedule.label,
        startAtIso: schedule.start ? schedule.start.toISOString() : null,
        citaId: appointment.id,
        terapiaId: appointment.terapiaId,
        terapeutaId: appointment.terapeutaId,
        appointmentStatus: appointment.estado,
        hasMeetingUrl: Boolean(appointment.meetingUrl),
        ...(options.attendanceChange ? {attendanceAction: options.attendanceChange.action, attendanceReason: options.attendanceChange.reason} : {}),
        ...(type === "appointment_rejected" ? {
          cancellationReason: appointment.cancellationReason,
          rescheduleRequested: true,
        } : {}),
      },
      createdAt: now,
    });
  }
}

function readSlotSchedule(slot) {
  const {start, timeZone} = assertFutureSlot(slot);
  const lima = wallParts(start);
  return {
    fecha: lima.date,
    hora: lima.time,
    timeZone,
    startAt: Timestamp.fromDate(start),
    startAtIso: start.toISOString(),
    modalidad: cleanText(slot.modality || "", 80),
    ubicacion: cleanText(slot.location || "", 300),
  };
}

function readManualSchedule(data) {
  assertAgendaZone(data);
  const fecha = cleanText(data.fecha || "", 10);
  const hora = cleanText(data.hora || "", 5);
  const timeZone = cleanText(data.timeZone || DEFAULT_TIME_ZONE, 80);
  const start = zonedDateTimeToDate(fecha, hora, timeZone);
  if (!start || start.getTime() <= Date.now()) {
    throw new HttpsError("failed-precondition", "La cita debe programarse en un horario futuro válido.");
  }
  return {
    fecha,
    hora,
    timeZone,
    startAt: Timestamp.fromDate(start),
    startAtIso: start.toISOString(),
    modalidad: cleanText(data.modalidad || "", 80),
    ubicacion: cleanText(data.ubicacion || "", 300),
  };
}

function mapDomainError(error) {
  if (error instanceof HttpsError) return error;
  const code = ["permission-denied", "failed-precondition", "invalid-argument"].includes(error.code) ?
    error.code : "internal";
  return new HttpsError(code, code === "internal" ? "No pudimos completar la operación." : error.message);
}

async function therapistRecipient(transaction, db, therapistId) {
  const therapist = (await transaction.get(db.doc(`therapists/${cleanId(therapistId, "profesional")}`))).data();
  return therapist && therapist.uid || "";
}

async function reserveAppointment(request, deps = {}) {
  assertAgendaZone(request.data || {});
  const auth = requireAuth(request);
  const data = request.data || {};
  const mode = cleanMode(data.mode || "patient");
  if (mode === "patient") await (deps.requireAccess || requirePatientAccess)(request);
  const db = deps.db || firestoreAdmin.getFirestore();
  const opRef = operationRef(db, auth.uid, data.requestId);
  const appointmentRef = db.collection(COLLECTIONS.appointments).doc();
  const requestedTherapyId = cleanText(data.terapiaId || data.therapyId || "", 160);
  if (data.terapiaId && data.therapyId && data.terapiaId !== data.therapyId) {
    throw new HttpsError("invalid-argument", "Selecciona una única terapia para la reserva.");
  }
  const startNewTherapy = readStartNewTherapyIntent(data.startNewTherapy, requestedTherapyId, mode);
  const therapistId = cleanId(data.terapeutaId, "profesional");
  const slotId = cleanText(data.availabilitySlotId || "", 160);

  try {
    return await db.runTransaction(async (transaction) => {
      const operation = await transaction.get(opRef);
      if (operation.exists) {
        if (operation.data().fingerprint !== fingerprint({action: "reserveAppointment", data})) {
          throw new HttpsError("already-exists", "El identificador de reintento corresponde a otra operación.");
        }
        return operation.data().result;
      }

      if (mode === "patient") {
        await requirePatientIdentity36(db, auth.uid, transaction);
        await requirePatientTerms35(db, auth.uid, transaction);
      }

      let therapySnapshot = requestedTherapyId ?
        await transaction.get(db.doc(`${COLLECTIONS.therapies}/${cleanId(requestedTherapyId, "terapia")}`)) : null;
      let therapy = therapySnapshot && therapySnapshot.data();
      if (requestedTherapyId && !therapy) {
        throw new HttpsError("not-found", "La terapia no existe.");
      }
      if (!therapy && mode !== "patient") {
        throw new HttpsError("failed-precondition", "Selecciona una terapia existente.");
      }

      let capacityGuard;
      if (!therapy) {
        capacityGuard = await readActiveTherapyGuard(transaction, db, auth.uid);
        const activeSnapshot = await transaction.get(activeTherapiesQuery(db, auth.uid));
        if (startNewTherapy) {
          assertActiveTherapyCapacity(activeSnapshot);
        } else {
          if (activeSnapshot.docs.length > 1) {
            throw new HttpsError("failed-precondition", "Selecciona la terapia para la que quieres reservar.");
          }
          therapySnapshot = activeSnapshot.docs[0] || null;
          therapy = therapySnapshot?.data();
        }
      }

      let actor;
      if (therapy) {
        actor = await authorizeTherapyActor(transaction, db, auth, therapy, mode);
        if ((therapy.estado || "").toLowerCase() !== "activo") {
          throw new HttpsError("failed-precondition", "La terapia no está activa.");
        }
        if (therapy.terapeutaId !== therapistId) {
          throw new HttpsError("failed-precondition", "El profesional no corresponde a la terapia.");
        }
        await assertClosureBookingAllowed(db, (ref) => transaction.get(ref), therapySnapshot.id);
        if ((therapy.citas || []).some((item) => isOpenAppointment(item.estado))) {
          throw new HttpsError("already-exists", "Ya existe una cita pendiente o confirmada para esta terapia.");
        }
      } else {
        actor = {mode: "patient", user: (await transaction.get(db.doc(`users/${auth.uid}`))).data() || {}};
      }

      const therapistSnapshot = await transaction.get(db.doc(`therapists/${therapistId}`));
      const therapist = therapistSnapshot.data();
      if (!therapist || therapist.activo === false) {
        throw new HttpsError("failed-precondition", "El profesional no está disponible para nuevas citas.");
      }
      await requireFormalizationBooking(db, (ref) => transaction.get(ref), therapist);
      assertReceptionAllowed(therapist);
      if (therapist.setupVersion === 1) {
        const owner = (await transaction.get(db.doc(`users/${therapist.uid}`))).data();
        if (!owner || owner.accountStatus === "suspended") throw new HttpsError("failed-precondition", "La cuenta del profesional no está disponible.");
      }

      let slotSnapshot = null;
      let schedule;
      if (slotId) {
        slotSnapshot = await transaction.get(db.doc(`${COLLECTIONS.slots}/${cleanId(slotId, "horario")}`));
        const slot = slotSnapshot.data();
        if (!slot || slot.status !== "available" || slot.therapistId !== therapistId) {
          throw new HttpsError("aborted", "El horario ya no está disponible. Elige otro bloque.");
        }
        if (therapist.setupVersion === 1 && !usableSlots(therapist, [slot]).length) {
          throw new HttpsError("failed-precondition", "El horario no corresponde a la modalidad disponible.");
        }
        schedule = readSlotSchedule(slot);
      } else {
        if (mode === "patient") throw new HttpsError("failed-precondition", "Selecciona un bloque disponible.");
        schedule = readManualSchedule(data);
      }

      const slot = slotSnapshot?.data();
      const stageContext = quoteStageContext(therapy, therapySnapshot?.id);
      let paymentQuote = null; let demoWalletRef; let demoWallet;
      if (mode === "patient") {
        paymentQuote = await resolveBookingQuote(db, (ref) => transaction.get(ref), therapistId, therapist, slot, slotId, stageContext);
        if (rescheduleCreditEnabled() && reschedulePreviewEnabled()) {
          demoWalletRef=db.doc(`reschedule_credit_demo_wallets/${auth.uid}`);
          demoWallet=(await transaction.get(demoWalletRef)).data();
          paymentQuote=quoteNewBookingCredit(paymentQuote, demoWallet, auth.uid);
          if (paymentQuote.creditDemo && data.confirmCreditDemo !== true) throw new HttpsError("failed-precondition", "Confirma explícitamente la reserva con pago simulado.");
        }
        if (cleanId(data.quoteId, "cotización") !== paymentQuote.quoteId) {
          throw new HttpsError("aborted", "La tarifa cambió. Revisa la nueva cotización antes de reservar.");
        }
      }

      const therapyRef = therapySnapshot ? therapySnapshot.ref : db.collection(COLLECTIONS.therapies).doc();
      const patientUid = therapy ? therapy.pacienteUid : auth.uid;
      if (mode !== "patient") {
        await requirePatientIdentity36(db, patientUid, transaction);
        await requirePatientTerms35(db, patientUid, transaction);
      }
      await requireInformedConsent35Qa(transaction, db, patientUid,
          therapistId, schedule.modalidad);
      const patientUser = patientUid === auth.uid ? actor.user :
        (await transaction.get(db.doc(`users/${patientUid}`))).data() || {};
      let approvedSurveySummary = null;
      if (mode === "patient") {
        if (data.shareSurveyHistoryConsent !== true) {
          throw new HttpsError("failed-precondition", "Debes aceptar compartir el resumen y el historial con el psicólogo de esta cita.");
        }
        const summarySnapshot = await transaction.get(
            db.doc(`survey_summaries/${patientUid}`));
        const summaryData = summarySnapshot.data();
        if (!summaryData?.confirmed || !summaryData.summary) {
          throw new HttpsError("failed-precondition", "Confirma el resumen de la encuesta antes de reservar.");
        }
        approvedSurveySummary = summaryData;
      }
      const now = FieldValue.serverTimestamp();
      const firstAppointmentId = initialAppointmentId(
          therapy, appointmentRef.id);
      const appointment = {
        id: appointmentRef.id,
        terapiaId: therapyRef.id,
        terapeutaId: therapistId,
        terapeutaNombre: cleanText(therapist.nombre || data.terapeutaNombre || "", 160),
        pacienteUid: patientUid,
        pacienteNombre: cleanText(patientUser.nombre || therapy && therapy.pacienteNombre || "", 160),
        pacienteEmail: cleanText(patientUser.email || therapy && therapy.pacienteEmail || "", 240),
        ...schedule,
        notas: cleanText(data.notas || ""),
        meetingProvider: mode === "patient" ? "" : cleanText(data.meetingProvider || "", 80),
        meetingUrl: mode === "patient" ? "" : cleanText(data.meetingUrl || "", 600),
        availabilitySlotId: slotId,
        ...(slot?.bookingOfferKey ? {bookingOfferKey: slot.bookingOfferKey} : {}),
        estado: "pendiente",
        ...(stageContext ? {tipoSesion: stageContext.stage} : {}),
        isInitialAppointment: firstAppointmentId === appointmentRef.id,
        version: 1,
        paymentOperationId: paymentQuote ? appointmentRef.id : "",
        paymentStatus: paymentQuote ? (paymentQuote.creditDemo ? "confirmed" : "pending") : "not_applicable",
        surveyHistoryConsent: mode === "patient",
        surveyHistoryConsentAt: mode === "patient" ? new Date().toISOString() : "",
        surveySummarySessionId: approvedSurveySummary?.sessionId || "",
        surveySummarySnapshot: approvedSurveySummary?.summary || null,
        paymentSnapshot: paymentQuote ? {
          isTest: paymentQuote.isTest,
          rateId: paymentQuote.rateId,
          ...(stageContext ? {sessionStage: stageContext.stage} : {}),
          rateVersion: paymentQuote.rateVersion,
          selectionVersion: paymentQuote.selectionVersion,
          name: paymentQuote.name,
          amountMinor: paymentQuote.amountMinor,
          currency: paymentQuote.currency,
          platformPercent: paymentQuote.platformPercent,
          psychologistPercent: paymentQuote.psychologistPercent,
          reconciliation: paymentQuote.reconciliation,
          provider: paymentQuote.provider,
          providerAccountId: paymentQuote.providerAccountId,
          providerMode: paymentQuote.providerMode,
          conditions: paymentQuote.conditions,
          commercialPolicy: paymentQuote.commercialPolicy,
        } : null,
      };
      const therapyBase = therapy || {
        usuarioId: patientUid,
        pacienteUid: patientUid,
        pacienteNombre: appointment.pacienteNombre,
        pacienteEmail: appointment.pacienteEmail,
        terapeutaId: therapistId,
        terapeutaNombre: appointment.terapeutaNombre,
        modalidad: appointment.modalidad,
        estado: "activo",
        ...(mode === "patient" && therapist.formalization37Reference &&
          registerFormalization37Qa() ? {formalization37Origin: "lurems"} : {}),
        ...(stageContext?.stage === EXPLORATION ? {etapaTerapeutica: EXPLORATION} : {}),
        fechaCreacion: new Date().toISOString(),
        createdAt: now,
      };

      // A positive difference reserves only credit and destination. The normal
      // booking/financial records are created after an API-verified synthetic payment.
      if (paymentQuote?.creditDemo?.dueMinor > 0) {
        const clock=deps.clock || Date.now;
        const expiresAtMs=Math.min(clock()+paymentQuote.commercialPolicy.holdMinutes*60000, schedule.startAt.toMillis());
        if (expiresAtMs<=clock()) throw new HttpsError("failed-precondition", "El horario venció.");
        const attemptId=fingerprint({uid: patientUid, requestId: data.requestId, type: "new_booking_credit"});
        const expiresAt=Timestamp.fromMillis(expiresAtMs);
        const base = {...therapyBase};
        delete base.createdAt;
        const operation={appointmentId: appointment.id, therapyId: therapyRef.id, patientUid, therapistId,
          reference: `LUR-${appointment.id.toUpperCase().slice(0, 12)}`, currency: "PEN", amountMinor: paymentQuote.amountMinor,
          paymentUrl: "", provider: "synthetic", reconciliation: "manual", rateSnapshot: appointment.paymentSnapshot, demoCreditOnly: true,
          expirationPolicyConfigured: true, expiresAt};
        transaction.create(db.doc(`${NEW_DEMO_BOOKINGS}/${attemptId}`), {id: attemptId, uid: patientUid, status: "awaiting_payment",
          quote: paymentQuote, appointment, therapyBase: base, existingTherapy: Boolean(therapy), firstAppointmentId,
          startNewTherapy,
          summary: appointmentSummary(appointment), operation, expiresAt,
          demoCheckout: buildCheckoutPreference(attemptId, {currency: "PEN", amountMinor: paymentQuote.creditDemo.dueMinor, expiresAt},
              {publicOrigin: "https://demo.invalid", notificationUrl: "https://demo.invalid/webhook"}, clock())});
        transaction.set(demoWalletRef, holdNewBookingCredit(demoWallet, paymentQuote));
        transaction.update(slotSnapshot.ref, {status: "reschedule_qa_hold", rescheduleQaAttemptId: attemptId, updatedAt: now});
        const result={bookingCreditAttemptId: attemptId, status: "awaiting_payment", expiresAtMs, creditDemo: paymentQuote.creditDemo,
          ...(startNewTherapy ? {startNewTherapySupported: true} : {})};
        transaction.create(opRef, {fingerprint: fingerprint({action: "reserveAppointment", data}), type: "reserve", actorUid: auth.uid, result, createdAt: now});
        return result;
      }
      // The fully covered booking consumes only the wallet and never calls Checkout.
      if (paymentQuote?.creditDemo) {
        await syncSessionBudgetQA(transaction, db, therapyRef.id, appointmentRef.id, "confirmed");
        transaction.set(demoWalletRef, spendNewBookingCredit(demoWallet, paymentQuote));
        const id=appointmentRef.id;
        transaction.create(db.doc(`reschedule_credit_demo_fundings/${id}`), {
          id, appointmentId: id, patientUid, therapistId, currency: "PEN", amountMinor: paymentQuote.amountMinor, status: "confirmed",
        });
        transaction.create(db.doc(`reschedule_credit_demo_session_review/${id}`), {
          therapistId, amountMinor: paymentQuote.amountMinor, psychologistPercent: paymentQuote.psychologistPercent,
          platformPercent: paymentQuote.platformPercent, status: "manual_review", createdAt: now,
        });
      }
      if (!therapy) markActiveTherapyAddition(transaction, capacityGuard);
      transaction.set(appointmentRef, {...appointment, createdAt: now, updatedAt: now});
      if (paymentQuote) {
        transaction.create(db.doc(`payment_operations/${appointmentRef.id}`), {
          reference: `LUR-${appointmentRef.id.toUpperCase().slice(0, 12)}`,
          appointmentId: appointmentRef.id,
          therapyId: therapyRef.id,
          patientUid,
          therapistId,
          status: paymentQuote.creditDemo ? "confirmed" : "pending",
          ...(paymentQuote.creditDemo ? {demoCreditOnly: true, externalPaidMinor: paymentQuote.creditDemo.dueMinor,
            paymentReference: `synthetic-${appointmentRef.id}`} : {}),
          amountMinor: paymentQuote.amountMinor,
          currency: paymentQuote.currency,
          paymentUrl: paymentQuote.creditDemo ? "" : paymentQuote.paymentUrl,
          provider: paymentQuote.creditDemo ? "synthetic" : paymentQuote.provider,
          providerAccountId: paymentQuote.creditDemo ? "" : paymentQuote.providerAccountId,
          providerMode: paymentQuote.creditDemo ? "test" : paymentQuote.providerMode,
          reconciliation: paymentQuote.creditDemo ? "manual" : paymentQuote.reconciliation,
          rateSnapshot: appointment.paymentSnapshot,
          expirationPolicyConfigured: true,
          expiresAt: Timestamp.fromMillis(Math.min(Date.now() + paymentQuote.commercialPolicy.holdMinutes * 60000, schedule.startAt.toMillis())),
          createdAt: now,
          updatedAt: now,
        });
      }
      transaction.set(therapyRef, {
        ...therapyBase,
        initialAppointmentId: firstAppointmentId,
        citas: replaceAppointmentSummary(therapyBase.citas, appointment.id, appointmentSummary(appointment)),
        updatedAt: now,
      }, {merge: true});
      if (slotSnapshot) {
        transaction.update(slotSnapshot.ref, {
          status: "booked", bookedBy: patientUid, appointmentId: appointment.id, updatedAt: now,
        });
      }
      setEventAndNotification(transaction, db, {
        appointment,
        actorUid: auth.uid,
        recipientUid: mode === "patient" ? therapist.uid : patientUid,
        type: "appointment_created",
        title: "Cita solicitada",
        message: "",
        requestId: data.requestId,
      });
      const result = {appointmentId: appointment.id, therapyId: therapyRef.id, appointment,
        ...(startNewTherapy ? {startNewTherapySupported: true} : {})};
      transaction.create(opRef, {fingerprint: fingerprint({action: "reserveAppointment", data}), type: "reserve", actorUid: auth.uid, result, createdAt: now});
      return result;
    });
  } catch (error) {
    throw mapDomainError(error);
  }
}

async function loadPaidRescheduleQuote(transaction, db, uid, appointmentId, nextSlotId, now) {
  const appointmentRef = db.doc(`${COLLECTIONS.appointments}/${appointmentId}`);
  const current = (await transaction.get(appointmentRef)).data();
  if (!current || current.pacienteUid !== uid) {
    throw new HttpsError("permission-denied", "Esta cita no está disponible para tu cuenta.");
  }
  const therapyRef = db.doc(`${COLLECTIONS.therapies}/${cleanId(current.terapiaId, "terapia")}`);
  const therapy = (await transaction.get(therapyRef)).data();
  if (!therapy || therapy.pacienteUid !== uid || !isOpenAppointment(current.estado)) {
    throw new HttpsError("failed-precondition", "La cita no está abierta para reprogramar.");
  }
  await assertClosureBookingAllowed(db, (ref) => transaction.get(ref), therapyRef.id);
  const slotRef = db.doc(`${COLLECTIONS.slots}/${nextSlotId}`);
  const slot = (await transaction.get(slotRef)).data();
  if (!slot || slot.status !== "available" || slot.therapistId !== therapy.terapeutaId ||
      nextSlotId === current.availabilitySlotId) {
    throw new HttpsError("aborted", "El nuevo horario ya no está disponible.");
  }
  assertCompatibleBooking(current, slot);
  const modality = normalizeModality(current.modalidad);
  if (modality !== normalizeModality(slot.modality) ||
      (modality === "presencial" && (!current.ubicacion || current.ubicacion !== slot.location))) {
    throw new HttpsError("failed-precondition", "Elige un horario de la misma modalidad y sede.");
  }
  const schedule = readSlotSchedule(slot);
  const paymentId = current.paymentOperationId;
  const payment = paymentId ?
    (await transaction.get(db.doc(`payment_operations/${cleanId(paymentId, "pago")}`))).data() : null;
  if (rescheduleCreditEnabled()) {
    if (!payment || payment.therapistId !== therapy.terapeutaId || payment.status !== "confirmed" || !payment.paymentReference) {
      return {appointmentRef, current, therapyRef, therapy, slotRef, schedule, quote: {status: "manual_review"}};
    }
    const fundingRef = db.doc(`reschedule_credit_demo_fundings/${cleanId(paymentId, "pago")}`);
    const stored = (await transaction.get(fundingRef)).data();
    const funding = stored || {id: paymentId, status: "confirmed", amountMinor: payment.amountMinor, currency: payment.currency,
      patientUid: payment.patientUid, appointmentId: payment.appointmentId, therapistId: payment.therapistId};
    const walletRef = db.doc(`reschedule_credit_demo_wallets/${uid}`);
    const creditWallet = (await transaction.get(walletRef)).data();
    const therapist = (await transaction.get(db.doc(`therapists/${therapy.terapeutaId}`))).data();
    if (!therapist || therapist.activo === false) throw new HttpsError("failed-precondition", "Profesional no disponible.");
    await requireCare37(db, (ref) => transaction.get(ref), therapist);
    const price = await resolveBookingQuote(db, (ref) => transaction.get(ref), therapy.terapeutaId, therapist, slot, nextSlotId, quoteStageContext(therapy, therapyRef.id));
    const quote = buildCreditQuote({appointment: {...current, id: appointmentId}, funding,
      newPriceMinor: price.amountMinor, creditWallet, now, slotId: nextSlotId, rateId: price.rateId, rateVersion: price.rateVersion});
    return {appointmentRef, current, therapyRef, therapy, slotRef, schedule, quote, dynamic: {walletRef, creditWallet, fundingRef, funding, price}};
  }
  if (registerFormalization37Qa()) {
    const therapist = (await transaction.get(
        db.doc(`therapists/${therapy.terapeutaId}`))).data();
    await requireCare37(db, (ref) => transaction.get(ref), therapist);
  }
  const quote = payment?.therapistId === therapy.terapeutaId ?
    quotePaidReschedule({...current, id: appointmentId}, payment, now) : {status: "manual_review"};
  if (quote.status === "preview") {
    quote.quoteId = rescheduleQuoteId(quote, {...current, id: appointmentId}, nextSlotId, schedule.startAtIso);
  }
  return {appointmentRef, current, therapyRef, therapy, slotRef, schedule, quote};
}

function assertRescheduleQA() {
  if (!reschedulePreviewEnabled()) throw new HttpsError("failed-precondition", "La reprogramación de prueba no está habilitada.");
}

// All workflow writes are intentionally restricted to the demo emulator.
async function getReschedulePaymentPreview(request, deps = {}) {
  assertRescheduleQA();
  assertAgendaZone(request.data || {});
  await (deps.requireAccess || requirePatientAccess)(request);
  const db = deps.db || firestoreAdmin.getFirestore();
  const clock = deps.clock || Date.now;
  const appointmentId = cleanId(request.data?.appointmentId, "cita");
  const nextSlotId = cleanId(request.data?.availabilitySlotId, "horario");
  return db.runTransaction(async (transaction) =>
    (await loadPaidRescheduleQuote(transaction, db, request.auth.uid, appointmentId, nextSlotId, clock())).quote,
  {readOnly: true});
}

const QA_RESCHEDULE = "reschedule_qa_operations";
const QA_GUARDS = "reschedule_qa_appointment_guards";
const QA_OBLIGATIONS = "reschedule_qa_obligations";
const QA_HOLD_MS = 10 * 60 * 1000;

async function loadDemoCreditHold(tx, db, attempt, attemptId) {
  if (!rescheduleCreditEnabled()) throw new HttpsError("failed-precondition", "La reprogramación dinámica de prueba no está habilitada.");
  const walletRef = db.doc(`reschedule_credit_demo_wallets/${attempt.uid}`);
  const fundingRef = db.doc(`reschedule_credit_demo_fundings/${attempt.originalPaymentId}`);
  const funding = (await tx.get(fundingRef)).data();
  const wallet = (await tx.get(walletRef)).data();
  if (funding?.heldBy !== attemptId || !wallet) throw new HttpsError("failed-precondition", "El saldo de prueba requiere revisión.");
  return {walletRef, fundingRef, funding, wallet};
}
function releaseDemoCreditHold(tx, hold, quote, confirmed) {
  tx.set(hold.walletRef, resolveWallet(hold.wallet, quote, confirmed));
  tx.update(hold.fundingRef, {heldBy: ""});
}

async function manageRescheduleQA(request, deps = {}) {
  assertRescheduleQA();
  await (deps.requireAccess || requirePatientAccess)(request);
  const {data = {}, auth: {uid}} = request;
  const {action} = data;
  const db = deps.db || firestoreAdmin.getFirestore();
  const clock = deps.clock || Date.now;
  if (["booking_demo_approve", "booking_demo_abandon", "booking_demo_status"].includes(action)) {
    if (!rescheduleCreditEnabled()) throw new HttpsError("failed-precondition", "Reserva de saldo demo no habilitada.");
    const id=cleanId(data.attemptId, "intento");
    const attempt=(await db.doc(`${NEW_DEMO_BOOKINGS}/${id}`).get()).data();
    if (!attempt || attempt.uid!==uid) throw new HttpsError("permission-denied", "El intento no pertenece a tu cuenta.");
    if (action==="booking_demo_status") {
      if (attempt.status==="awaiting_payment" && attempt.expiresAt.toMillis()<=clock()) {
        return settleNewBookingCredit(db, {id, uid, action: "expire", now: clock()});
      }
      return {status: attempt.status, appointmentId: attempt.status==="confirmed"?attempt.appointment.id:null};
    }
    if (action==="booking_demo_abandon") return settleNewBookingCredit(db, {id, uid, action: "abandon", now: clock()});
    // Server fixture only: no user-supplied payment ID, amount or provider result.
    const payment={id: BigInt("0x"+id.slice(0, 16)).toString(), external_reference: id, currency_id: "PEN",
      transaction_amount: attempt.quote.creditDemo.dueMinor/100, collector_id: "1", live_mode: false, status: "approved", date_approved: new Date(clock()).toISOString()};
    return settleNewBookingCredit(db, {id, uid, action: "payment", payment, config: {mode: "test", collectorId: "1"}, now: clock()});
  }
  if (action === "own_attempt") {
    const appointmentId = cleanId(data.appointmentId, "cita");
    const guard = (await db.doc(`${QA_GUARDS}/${appointmentId}`).get()).data();
    if (!guard?.attemptId) return {status: "none"};
    const activeRef = db.doc(`${QA_RESCHEDULE}/${guard.attemptId}`);
    return db.runTransaction(async (tx) => {
      const attempt = (await tx.get(activeRef)).data();
      if (!attempt || attempt.uid !== uid || attempt.status !== "awaiting_payment") return {status: "none"};
      if (attempt.expiresAt.toMillis() > clock()) {
        return {attemptId: guard.attemptId, status: attempt.status, quote: attempt.quote,
          slotId: attempt.slotId, schedule: attempt.schedule, expiresAtMs: attempt.expiresAt.toMillis()};
      }
      const slotRef = db.doc(`${COLLECTIONS.slots}/${attempt.slotId}`);
      const slot = (await tx.get(slotRef)).data();
      const updatedAt = FieldValue.serverTimestamp();
      const credit = attempt.dynamicCredit ? await loadDemoCreditHold(tx, db, attempt, guard.attemptId) : null;
      if (credit) releaseDemoCreditHold(tx, credit, attempt.quote, false);
      if (slot?.status === "reschedule_qa_hold" && slot.rescheduleQaAttemptId === guard.attemptId) {
        tx.update(slotRef, {status: "available", rescheduleQaAttemptId: "", updatedAt});
      }
      tx.update(activeRef, {status: "expired", finishedAt: updatedAt});
      return {status: "expired"};
    });
  }
  if (!["prepare", "simulate_payment", "abandon"].includes(action) && !(deps.internalDemo && rescheduleCreditEnabled() && ["verified_payment", "expire"].includes(action))) {
    throw new HttpsError("invalid-argument", "Acción de prueba inválida.");
  }
  try {
    if (action === "prepare") {
      const appointmentId = cleanId(data.appointmentId, "cita");
      const slotId = cleanId(data.availabilitySlotId, "horario");
      const requestId = cleanId(data.requestId, "identificador de operación");
      if (!/^[A-Za-z0-9_-]{1,120}$/.test(requestId)) throw new HttpsError("invalid-argument", "Identificador de reintento inválido.");
      const attemptId = fingerprint({uid, requestId});
      const attemptRef = db.doc(`${QA_RESCHEDULE}/${attemptId}`);
      const guardRef = db.doc(`${QA_GUARDS}/${appointmentId}`);
      return await db.runTransaction(async (tx) => {
        const now = clock();
        const previous = (await tx.get(attemptRef)).data();
        if (previous) {
          if (previous.appointmentId !== appointmentId || previous.slotId !== slotId || previous.quote.quoteId !== data.quoteId) {
            throw new HttpsError("already-exists", "El reintento no corresponde a esta cotización.");
          }
          return {attemptId, status: previous.status, expiresAtMs: previous.expiresAt.toMillis()};
        }
        const context = await loadPaidRescheduleQuote(tx, db, uid, appointmentId, slotId, now);
        const {current, quote, schedule, slotRef, therapyRef} = context;
        if (quote.status !== "preview" || quote.quoteId !== data.quoteId) {
          throw new HttpsError("failed-precondition", "El importe o la cita cambió. Revisa el detalle nuevamente.");
        }
        const guard = (await tx.get(guardRef)).data();
        const active = guard?.attemptId ? (await tx.get(db.doc(`${QA_RESCHEDULE}/${guard.attemptId}`))).data() : null;
        if (active?.status === "awaiting_payment") {
          throw new HttpsError("failed-precondition", "Cierra primero el intento de reprogramación anterior.");
        }
        const originalStart = resolveSchedule(current).start?.getTime();
        const expiresAtMs = Math.min(now + QA_HOLD_MS, originalStart, schedule.startAt.toMillis());
        if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= now) {
          throw new HttpsError("failed-precondition", "El horario cambió. Elige otro bloque.");
        }
        const dynamic = context.dynamic;
        let demoCheckout = null;
        if (dynamic) {
          if (dynamic.funding.heldBy || dynamic.funding.consumedBy) throw new HttpsError("aborted", "El pago ya está reservado.");
          tx.set(dynamic.walletRef, reserveWallet(dynamic.creditWallet, quote));
          tx.set(dynamic.fundingRef, {...dynamic.funding, heldBy: attemptId});
          if (quote.dueMinor > 0) {
            // Same builder as Checkout Pro, only a synthetic payload. No invoke of providerClient or external URL.
            demoCheckout = buildCheckoutPreference(attemptId, {amountMinor: quote.dueMinor, currency: "PEN", expiresAt: Timestamp.fromMillis(expiresAtMs)},
                {publicOrigin: "https://demo.invalid", notificationUrl: "https://demo.invalid/webhook"}, now);
          }
        }
        tx.create(attemptRef, {
          uid, appointmentId, slotId, therapyId: therapyRef.id, originalSlotId: current.availabilitySlotId || "",
          originalVersion: current.version || 1, originalPaymentId: current.paymentOperationId,
          quote, schedule, status: "awaiting_payment", expiresAt: Timestamp.fromMillis(expiresAtMs),
          ...(dynamic ? {dynamicCredit: true, priceSnapshot: dynamic.price, demoCheckout} : {}),
          createdAt: FieldValue.serverTimestamp(),
        });
        tx.set(guardRef, {attemptId});
        tx.update(slotRef, {status: "reschedule_qa_hold", rescheduleQaAttemptId: attemptId, updatedAt: FieldValue.serverTimestamp()});
        return {attemptId, status: "awaiting_payment", expiresAtMs};
      });
    }
    const attemptId = cleanId(data.attemptId, "intento");
    const attemptRef = db.doc(`${QA_RESCHEDULE}/${attemptId}`);
    return await db.runTransaction(async (tx) => {
      const now = clock();
      const attempt = (await tx.get(attemptRef)).data();
      if (!attempt || attempt.uid !== uid) throw new HttpsError("permission-denied", "El intento no pertenece a tu cuenta.");
      let verifiedResult; let verifiedReceiptRef;
      const internalPayment = action === "verified_payment";
      if (internalPayment) {
        if (!attempt.dynamicCredit || !deps.internalDemo || deps.config?.mode !== "test") throw new HttpsError("failed-precondition", "Pago demo inválido.");
        const payment = deps.payment;
        const paymentId = String(payment?.id || "");
        if (!/^\d+$/.test(paymentId)) throw new HttpsError("invalid-argument", "Recibo inválido.");
        verifiedReceiptRef = db.doc(`reschedule_credit_demo_receipts/${paymentId}`);
        const prior = (await tx.get(verifiedReceiptRef)).data();
        verifiedResult = classifyVerifiedPayment({payment, config: deps.config, now, receiptOwner: prior?.operationId,
          operation: {id: attemptId, quote: attempt.quote, status: attempt.status === "confirmed_simulated" ? "confirmed" : attempt.status,
            paymentId: attempt.verifiedPaymentId, expiresAtMs: attempt.expiresAt.toMillis()}});
        if (prior && verifiedResult.action === "confirm") verifiedResult={action: "review", reason: "receipt_already_registered"};
        if (verifiedResult.action === "review") {
          // A review entry never consumes funds. An overdue hold is released by expiry sweep.
          tx.set(db.doc(`reschedule_credit_demo_review/${attemptId}_${paymentId}`), {attemptId, paymentId, reason: verifiedResult.reason});
          return {attemptId, status: "needs_review"};
        }
        if (["pending", "unchanged"].includes(verifiedResult.action)) return {attemptId, status: attempt.status};
      }
      if (attempt.status !== "awaiting_payment") return {attemptId, status: attempt.status};
      const nextSlotRef = db.doc(`${COLLECTIONS.slots}/${attempt.slotId}`);
      const slot = (await tx.get(nextSlotRef)).data();
      const ownHold = slot?.status === "reschedule_qa_hold" && slot.rescheduleQaAttemptId === attemptId;
      const stamp = FieldValue.serverTimestamp();
      const credit = attempt.dynamicCredit ? await loadDemoCreditHold(tx, db, attempt, attemptId) : null;
      const finish = (status, release = true) => {
        if (credit && release) releaseDemoCreditHold(tx, credit, attempt.quote, false);
        tx.update(attemptRef, {status, finishedAt: stamp});
        if (release && ownHold) tx.update(nextSlotRef, {status: "available", rescheduleQaAttemptId: "", updatedAt: stamp});
        return {attemptId, status};
      };
      if (attempt.expiresAt.toMillis() <= now) return finish("expired");
      if (action === "abandon" || verifiedResult?.action === "release") return finish("abandoned");
      if (action === "expire") return {attemptId, status: attempt.status};
      const appointmentRef = db.doc(`${COLLECTIONS.appointments}/${attempt.appointmentId}`);
      const current = (await tx.get(appointmentRef)).data();
      const therapyRef = db.doc(`${COLLECTIONS.therapies}/${attempt.therapyId}`);
      const therapy = (await tx.get(therapyRef)).data();
      const originalPayment = (await tx.get(db.doc(`payment_operations/${attempt.originalPaymentId}`))).data();
      const originalSlotRef = attempt.originalSlotId ? db.doc(`${COLLECTIONS.slots}/${attempt.originalSlotId}`) : null;
      const originalSlot = originalSlotRef ? (await tx.get(originalSlotRef)).data() : null;
      const stillPaid = originalPayment?.therapistId === therapy?.terapeutaId &&
        originalPayment?.status === "confirmed" && current?.paymentStatus === "confirmed" &&
        originalPayment.amountMinor === attempt.quote.originalPaidMinor &&
        originalPayment.currency === attempt.quote.currency &&
        originalPayment.appointmentId === attempt.appointmentId && originalPayment.patientUid === uid;
      if (!ownHold || !stillPaid || !isOpenAppointment(current?.estado) ||
          current.pacienteUid !== uid || therapy?.pacienteUid !== uid ||
          current.terapiaId !== attempt.therapyId || (current.version || 1) !== attempt.originalVersion ||
          current.paymentOperationId !== attempt.originalPaymentId || slot.therapistId !== therapy.terapeutaId ||
          (attempt.originalSlotId && originalSlot?.appointmentId !== attempt.appointmentId)) {
        if (internalPayment) {
          tx.set(db.doc(`reschedule_credit_demo_review/${attemptId}_${verifiedResult.paymentId}`),
              {attemptId, paymentId: verifiedResult.paymentId, reason: "reservation_inconsistent"});
        }
        return finish("needs_review");
      }
      await assertClosureBookingAllowed(db, (ref) => tx.get(ref), therapyRef.id);
      // This is a fixture, not a callback or a claim that Mercado Pago received money.
      const obligation = credit ?
        penaltyAccounting(attempt.quote, credit.funding.feeMinor, therapy.terapeutaId) :
        reschedulePenaltyObligation(attempt.quote);
      const update = {
        ...attempt.schedule, estado: "pendiente", meetingProvider: "", meetingUrl: "",
        availabilitySlotId: attempt.slotId, version: attempt.originalVersion + 1,
        ...(credit ? {paymentOperationId: attemptId, paymentSnapshot: attempt.priceSnapshot, paymentStatus: "confirmed"} : {}),
      };
      const next = {...current, ...update, id: attempt.appointmentId};
      const recipientUid = await therapistRecipient(tx, db, therapy.terapeutaId);
      const priorObligationRef = db.doc(`professional_obligations/${attempt.originalPaymentId}`);
      const priorObligation = credit ? (await tx.get(priorObligationRef)).data() : null;
      let syntheticReceiptRef = null;
      if (internalPayment) {
        syntheticReceiptRef = verifiedReceiptRef;
      } else if (credit && attempt.quote.dueMinor > 0) {
        // A deterministic test-only response equivalent to an API-verified
        // receipt. Do not use user-supplied amounts, status or provider IDs.
        const syntheticId = BigInt("0x" + attemptId.slice(0, 16)).toString();
        syntheticReceiptRef = db.doc(`reschedule_credit_demo_receipts/${syntheticId}`);
        const receipt = (await tx.get(syntheticReceiptRef)).data();
        const verified = classifyVerifiedPayment({
          payment: {id: syntheticId, collector_id: "1", live_mode: false, external_reference: attemptId,
            currency_id: "PEN", transaction_amount: attempt.quote.dueMinor/100, status: "approved", date_approved: new Date(now).toISOString()},
          operation: {id: attemptId, quote: attempt.quote, status: attempt.status, expiresAtMs: attempt.expiresAt.toMillis()},
          config: {mode: "test", collectorId: "1"}, now, receiptOwner: receipt?.operationId,
        });
        if (receipt || verified.action !== "confirm") return finish("needs_review");
      }
      if (credit) {
        if (syntheticReceiptRef) tx.create(syntheticReceiptRef, {operationId: attemptId, synthetic: true});
        if (internalPayment) tx.update(attemptRef, {verifiedPaymentId: verifiedResult.paymentId});
        // Synthetic evidence is separate from verified provider receipts. A new
        // full-price funding snapshot is not a claim about amount charged externally.
        releaseDemoCreditHold(tx, credit, attempt.quote, true);
        tx.update(credit.fundingRef, {consumedBy: attemptId});
        tx.create(db.doc(`reschedule_credit_demo_fundings/${attemptId}`), {
          id: attemptId, status: "confirmed", patientUid: uid, appointmentId: attempt.appointmentId,
          therapistId: therapy.terapeutaId, amountMinor: attempt.quote.newPriceMinor, currency: "PEN",
        });
        tx.create(db.doc(`payment_operations/${attemptId}`), {
          patientUid: uid, appointmentId: attempt.appointmentId, therapyId: attempt.therapyId, therapistId: therapy.terapeutaId,
          amountMinor: attempt.quote.newPriceMinor, currency: "PEN", externalPaidMinor: attempt.quote.dueMinor,
          status: "confirmed", paymentReference: `synthetic-${attemptId}`, provider: "synthetic", reconciliation: "manual",
          rateSnapshot: attempt.priceSnapshot, createdAt: stamp, demoCreditOnly: true,
        });
        if (priorObligation) tx.update(priorObligationRef, {status: "refund_review", pendingMinor: 0, updatedAt: stamp});
        tx.create(db.doc(`reschedule_credit_demo_session_review/${attemptId}`), {
          therapistId: therapy.terapeutaId, amountMinor: attempt.quote.newPriceMinor,
          psychologistPercent: attempt.priceSnapshot.psychologistPercent, platformPercent: attempt.priceSnapshot.platformPercent,
          status: "manual_review", createdAt: stamp,
        });
      }
      tx.update(appointmentRef, {...update, updatedAt: stamp});
      tx.update(therapyRef, {
        citas: replaceAppointmentSummary(therapy.citas, attempt.appointmentId, appointmentSummary(next)), updatedAt: stamp,
      });
      tx.update(nextSlotRef, {status: "booked", rescheduleQaAttemptId: "", bookedBy: uid, appointmentId: attempt.appointmentId, updatedAt: stamp});
      if (originalSlotRef) {
        tx.update(originalSlotRef, {status: "available", bookedBy: "", appointmentId: "", updatedAt: stamp});
      }
      if (credit && attempt.quote.penaltyMinor) {
        tx.create(db.doc(`reschedule_credit_demo_penalties/${attemptId}`), {
          ...obligation, appointmentId: attempt.appointmentId, source: "synthetic_reschedule_penalty", createdAt: stamp,
        });
      } else if (obligation.calculatedMinor) {
        tx.create(db.doc(`${QA_OBLIGATIONS}/${attemptId}`), {
          ...obligation, therapistId: therapy.terapeutaId, appointmentId: attempt.appointmentId,
          source: "synthetic_reschedule_penalty", status: "simulated", createdAt: stamp,
        });
      }
      setEventAndNotification(tx, db, {
        appointment: next, actorUid: uid, recipientUid, type: "appointment_rescheduled",
        title: "Cita reprogramada", message: "", requestId: attemptId,
      });
      return finish("confirmed_simulated", false);
    });
  } catch (error) {
    throw mapDomainError(error);
  }
}

async function rescheduleAppointment(request) {
  assertAgendaZone(request.data || {});
  const auth = requireAuth(request);
  const data = request.data || {};
  const db = firestoreAdmin.getFirestore();
  const appointmentId = cleanId(data.appointmentId || data.citaId, "cita");
  const opRef = operationRef(db, auth.uid, data.requestId);
  const appointmentRef = db.doc(`${COLLECTIONS.appointments}/${appointmentId}`);
  const nextSlotId = cleanText(data.availabilitySlotId || "", 160);

  try {
    return await db.runTransaction(async (transaction) => {
      const operation = await transaction.get(opRef);
      if (operation.exists) {
        if (operation.data().fingerprint !== fingerprint({action: "rescheduleAppointment", data})) {
          throw new HttpsError("already-exists", "El identificador de reintento corresponde a otra operación.");
        }
        return operation.data().result;
      }
      const current = (await transaction.get(appointmentRef)).data();
      if (!current) throw new HttpsError("not-found", "La cita no existe.");
      if (!isOpenAppointment(current.estado)) {
        throw new HttpsError("failed-precondition", "Solo se puede reprogramar una cita abierta.");
      }
      const therapyRef = db.doc(`${COLLECTIONS.therapies}/${cleanId(current.terapiaId, "terapia")}`);
      const therapy = (await transaction.get(therapyRef)).data();
      if (!therapy) throw new HttpsError("failed-precondition", "La terapia asociada no existe.");
      const actor = await authorizeTherapyActor(transaction, db, auth, therapy, data.mode || "patient");
      if (actor.mode === "psychologist") {
        await requireCare37(db, (ref) => transaction.get(ref), actor.therapist);
      }
      await assertClosureBookingAllowed(db, (ref) => transaction.get(ref), therapyRef.id);
      await enforcePrivacyBooking(db, transaction, therapy.pacienteUid, therapy.terapeutaId);
      assertCommercialChange(current, actor.mode, "reschedule");
      let nextSlotSnapshot = null;
      let schedule;
      if (nextSlotId) {
        nextSlotSnapshot = await transaction.get(db.doc(`${COLLECTIONS.slots}/${cleanId(nextSlotId, "horario")}`));
        const slot = nextSlotSnapshot.data();
        if (!slot || slot.status !== "available" || slot.therapistId !== therapy.terapeutaId) {
          throw new HttpsError("aborted", "El nuevo horario ya no está disponible.");
        }
        assertCompatibleBooking(current, slot);
        schedule = readSlotSchedule(slot);
      } else {
        if (actor.mode === "patient") throw new HttpsError("failed-precondition", "Selecciona un bloque disponible.");
        schedule = readManualSchedule(data);
        if (current.bookingOfferKey && current.paymentSnapshot) {
          assertCompatibleBooking(current, {bookingOfferKey: current.bookingOfferKey, location: schedule.ubicacion, modality: schedule.modalidad});
        }
      }
      const previousSlotSnapshot = current.availabilitySlotId ?
        await transaction.get(db.doc(`${COLLECTIONS.slots}/${cleanId(current.availabilitySlotId, "horario anterior")}`)) : null;
      const paymentRef = current.paymentOperationId ? db.doc(`payment_operations/${cleanId(current.paymentOperationId, "pago")}`) : null;
      const payment = paymentRef ? (await transaction.get(paymentRef)).data() : null;
      if (payment?.status === "pending" && (!payment.expiresAt || payment.expiresAt.toMillis() <= Date.now())) {
        throw new HttpsError("failed-precondition", "El plazo de pago terminó; la reserva requiere revisión antes de reprogramar.");
      }
      const now = FieldValue.serverTimestamp();
      const next = {
        ...current,
        id: appointmentId,
        ...schedule,
        notas: cleanText(data.notas === undefined ? current.notas || "" : data.notas),
        availabilitySlotId: nextSlotId,
        estado: "pendiente",
        version: Number(current.version || 1) + 1,
      };
      if (actor.mode !== "patient") {
        next.meetingProvider = cleanText(data.meetingProvider === undefined ? current.meetingProvider || "" : data.meetingProvider, 80);
        next.meetingUrl = cleanText(data.meetingUrl === undefined ? current.meetingUrl || "" : data.meetingUrl, 600);
      }
      const recipientUid = actor.mode === "patient" ?
        await therapistRecipient(transaction, db, therapy.terapeutaId) :
        current.pacienteUid;
      if (payment?.expiresAt && ["pending", "submitted"].includes(payment.status)) {
        transaction.update(paymentRef, {expiresAt: Timestamp.fromMillis(Math.min(payment.expiresAt.toMillis(), schedule.startAt.toMillis())), updatedAt: now});
      }
      transaction.update(appointmentRef, {
        ...schedule,
        notas: next.notas,
        availabilitySlotId: nextSlotId,
        estado: next.estado,
        meetingProvider: next.meetingProvider || "",
        meetingUrl: next.meetingUrl || "",
        version: next.version,
        updatedAt: now,
      });
      transaction.update(therapyRef, {
        citas: replaceAppointmentSummary(therapy.citas, appointmentId, appointmentSummary(next)),
        updatedAt: now,
      });
      if (nextSlotSnapshot) {
        transaction.update(nextSlotSnapshot.ref, {
          status: "booked", bookedBy: current.pacienteUid, appointmentId, updatedAt: now,
        });
      }
      if (previousSlotSnapshot && previousSlotSnapshot.exists &&
          previousSlotSnapshot.ref.id !== nextSlotId &&
          previousSlotSnapshot.data().appointmentId === appointmentId) {
        transaction.update(previousSlotSnapshot.ref, {
          status: "available", bookedBy: "", appointmentId: "", updatedAt: now,
        });
      }
      setEventAndNotification(transaction, db, {
        appointment: next,
        actorUid: auth.uid,
        recipientUid,
        type: "appointment_rescheduled",
        title: "Cita reprogramada",
        message: "",
        requestId: data.requestId,
      });
      const result = {appointmentId, therapyId: therapyRef.id, appointment: next};
      transaction.create(opRef, {fingerprint: fingerprint({action: "rescheduleAppointment", data}), type: "reschedule", actorUid: auth.uid, result, createdAt: now});
      return result;
    });
  } catch (error) {
    throw mapDomainError(error);
  }
}

async function changeAppointmentStatus(request) {
  const auth = requireAuth(request);
  const data = request.data || {};
  const db = firestoreAdmin.getFirestore();
  const appointmentId = cleanId(data.appointmentId || data.citaId, "cita");
  const opRef = operationRef(db, auth.uid, data.requestId);
  const appointmentRef = db.doc(`${COLLECTIONS.appointments}/${appointmentId}`);
  const requestedStatus = normalizeStatus(data.status || data.estado, "");

  try {
    return await db.runTransaction(async (transaction) => {
      const operation = await transaction.get(opRef);
      if (operation.exists) {
        if (operation.data().fingerprint !== fingerprint({action: "changeAppointmentStatus", data})) {
          throw new HttpsError("already-exists", "El identificador de reintento corresponde a otra operación.");
        }
        return operation.data().result;
      }
      const current = (await transaction.get(appointmentRef)).data();
      if (!current) throw new HttpsError("not-found", "La cita no existe.");
      const therapyRef = db.doc(`${COLLECTIONS.therapies}/${cleanId(current.terapiaId, "terapia")}`);
      const therapy = (await transaction.get(therapyRef)).data();
      if (!therapy) throw new HttpsError("failed-precondition", "La terapia asociada no existe.");
      const actor = await authorizeTherapyActor(transaction, db, auth, therapy, data.mode || "patient");
      if (actor.mode === "psychologist") {
        await requireCare37(db, (ref) => transaction.get(ref), actor.therapist);
      }
      await assertClosureBookingAllowed(db, (ref) => transaction.get(ref), therapyRef.id);

      if (data.sessionAction || requestedStatus === "realizada" || current.estado === "realizada" && requestedStatus === "confirmada") {
        if (localClosure23Enabled() && (current.estado === "confirmada" ||
            (await transaction.get(db.doc(`${closureCollection}/${appointmentId}`))).exists)) {
          throw new HttpsError("failed-precondition", "Usa el flujo de cierre QA de esta cita.");
        }
        const serverNow = new Date();
        const attendance = attendanceChange(current, data, {...actor, uid: auth.uid}, serverNow);
        const targetStatus = attendance.action === "undo" ? "confirmada" : "realizada";
        if (requestedStatus !== targetStatus) throw new HttpsError("invalid-argument", "La acción de atención y el estado solicitado no coinciden.");
        if (attendance.action === "undo" && (therapy.citas || []).some((item) => item.citaId !== appointmentId && isOpenAppointment(item.estado))) {
          throw new HttpsError("failed-precondition", "Ya existe otra cita abierta en este proceso. Resuélvela antes de deshacer la realización.");
        }
        const recordedAt = serverNow.toISOString();
        const next = {...current, ...attendance.update, id: appointmentId,
          version: Number(current.version || 1) + 1, attendanceUpdatedAt: recordedAt};
        const eventType = attendance.action === "complete" ? "appointment_completed" : attendance.action === "correct" ? "appointment_attendance_corrected" : "appointment_completion_undone";
        const title = attendance.action === "complete" ? "Sesión realizada" : attendance.action === "correct" ? "Datos de atención corregidos" : "Registro de realización deshecho";
        const revision = {action: attendance.action, before: attendance.before, after: attendanceSnapshot(next),
          reason: attendance.reason, actorUid: auth.uid, recordedAt};
        const update = {...attendance.update, version: next.version, attendanceUpdatedAt: recordedAt, updatedAt: FieldValue.serverTimestamp()};
        if (attendance.action === "complete") update.completedAt = Timestamp.fromDate(serverNow);
        transaction.update(appointmentRef, update);
        transaction.update(therapyRef, {citas: replaceAppointmentSummary(therapy.citas, appointmentId, appointmentSummary(next)), updatedAt: FieldValue.serverTimestamp()});
        setEventAndNotification(transaction, db, {appointment: next, actorUid: auth.uid,
          recipientUid: current.pacienteUid, type: eventType, title, requestId: data.requestId,
          message: attendance.reason, attendanceChange: revision});
        const result = {appointmentId, therapyId: therapyRef.id, appointment: next};
        transaction.create(opRef, {fingerprint: fingerprint({action: "changeAppointmentStatus", data}), type: "attendance", actorUid: auth.uid, result, createdAt: FieldValue.serverTimestamp()});
        return result;
      }
      const professionalRejection = requestedStatus === "cancelada" && actor.mode === "psychologist";
      const cancellationReason = requestedStatus === "cancelada" ? cleanText(data.reason || "", 500) : "";
      if (professionalRejection && data.expectedVersion !== Number(current.version || 1)) {
        throw new HttpsError("aborted", "La cita cambió. Actualiza la agenda y revisa el horario antes de rechazarla.");
      }
      if (professionalRejection && !cancellationReason) {
        throw new HttpsError("invalid-argument", "Indica el motivo y solicita al paciente que elija un nuevo horario.");
      }
      if (requestedStatus === "cancelada") assertCommercialChange(current, actor.mode, "cancel");
      if (current.paymentOperationId && current.estado === "cancelada" && requestedStatus !== "cancelada") {
        throw new HttpsError("failed-precondition", "Una reserva comercial cerrada no se reabre; solicita una nueva reserva.");
      }
      assertTransition(actor.mode, current.estado, requestedStatus);
      const recipientUid = actor.mode === "patient" ?
        await therapistRecipient(transaction, db, therapy.terapeutaId) : current.pacienteUid;
      const previousSlotSnapshot = requestedStatus === "cancelada" && current.availabilitySlotId ?
        await transaction.get(db.doc(`${COLLECTIONS.slots}/${cleanId(current.availabilitySlotId, "horario")}`)) : null;
      const paymentSnapshot = requestedStatus === "cancelada" && current.paymentOperationId ?
        await transaction.get(db.doc(`payment_operations/${cleanId(current.paymentOperationId, "pago")}`)) : null;
      const obligationRef = current.paymentOperationId ? db.doc(`professional_obligations/${current.paymentOperationId}`) : null;
      const obligationSnapshot = requestedStatus === "cancelada" && obligationRef ? await transaction.get(obligationRef) : null;
      if (requestedStatus === "cancelada") {
        await syncSessionBudgetQA(transaction, db, therapyRef.id, appointmentId, "cancelled");
      }
      const now = FieldValue.serverTimestamp();
      const next = {
        ...current,
        id: appointmentId,
        estado: requestedStatus,
        version: Number(current.version || 1) + 1,

        ...(requestedStatus === "cancelada" ? {
          cancelledAt: new Date().toISOString(),
          cancellationReason,
          cancellationActorMode: actor.mode,
          rescheduleRequested: professionalRejection,
          cancelledBy: auth.uid,
        } : {}),
      };
      const update = {estado: next.estado, version: next.version, updatedAt: now};
      if (requestedStatus === "cancelada") {
        update.cancelledAt = now;
        update.cancelledBy = auth.uid;
        update.cancellationReason = next.cancellationReason;
        update.cancellationActorMode = actor.mode;
        update.rescheduleRequested = professionalRejection;
      }
      if (previousSlotSnapshot && previousSlotSnapshot.exists &&
          previousSlotSnapshot.data().appointmentId === appointmentId) {
        transaction.update(previousSlotSnapshot.ref, {
          status: professionalRejection ? "closed" : "available",
          bookedBy: "", appointmentId: "", updatedAt: now,
          ...(professionalRejection ? {closedBy: auth.uid, closedAt: now} : {}),
        });
      }
      if (paymentSnapshot && paymentSnapshot.exists) {
        const payment = paymentSnapshot.data();
        const paymentStatus = ["confirmed", "refund_review"].includes(payment.status) ?
          "refund_review" :
          ["pending", "submitted"].includes(payment.status) ? "cancelled" : payment.status;
        transaction.update(paymentSnapshot.ref, {
          status: paymentStatus,
          cancellationReviewRequired: payment.status === "confirmed",
          updatedAt: now,
        });
        next.paymentStatus = paymentStatus;
        update.paymentStatus = paymentStatus;
      }
      if (obligationSnapshot?.exists) transaction.update(obligationRef, {status: "refund_review", updatedAt: now});
      transaction.update(appointmentRef, update);
      transaction.update(therapyRef, {
        citas: replaceAppointmentSummary(therapy.citas, appointmentId, appointmentSummary(next)),
        updatedAt: now,
      });
      const type = requestedStatus === "confirmada" ? "appointment_confirmed" :
        requestedStatus === "realizada" ? "appointment_completed" :
        requestedStatus === "cancelada" ? (professionalRejection ? "appointment_rejected" : "appointment_cancelled") : "appointment_pending";
      const titles = {
        appointment_confirmed: "Cita confirmada",
        appointment_completed: "Sesión realizada",
        appointment_cancelled: "Cita cancelada",
        appointment_rejected: "Tu profesional solicita un nuevo horario",
        appointment_pending: "Cita pendiente de confirmación",
      };
      setEventAndNotification(transaction, db, {
        appointment: next,
        actorUid: auth.uid,
        recipientUid,
        type,
        title: titles[type],
        message: professionalRejection ? `${cancellationReason} · No podré atenderte en este horario. Elige un nuevo horario disponible desde Mis sesiones. Si ya pagaste, tu pago requiere revisión; no se devuelve ni se aplica automáticamente a otra reserva.` : next.cancellationReason || "",
        requestId: data.requestId,
      });
      const result = {appointmentId, therapyId: therapyRef.id, appointment: next};
      transaction.create(opRef, {fingerprint: fingerprint({action: "changeAppointmentStatus", data}), type: "status", actorUid: auth.uid, result, createdAt: now});
      return result;
    });
  } catch (error) {
    throw mapDomainError(error);
  }
}

async function updateAppointmentDetails(request) {
  const auth = requireAuth(request);
  const data = request.data || {};
  const db = firestoreAdmin.getFirestore();
  const appointmentId = cleanId(data.appointmentId || data.citaId, "cita");
  const opRef = operationRef(db, auth.uid, data.requestId);
  const appointmentRef = db.doc(`${COLLECTIONS.appointments}/${appointmentId}`);

  try {
    return await db.runTransaction(async (transaction) => {
      const operation = await transaction.get(opRef);
      if (operation.exists) {
        if (operation.data().fingerprint !== fingerprint({action: "updateAppointmentDetails", data})) {
          throw new HttpsError("already-exists", "El identificador de reintento corresponde a otra operación.");
        }
        return operation.data().result;
      }
      const current = (await transaction.get(appointmentRef)).data();
      if (!current) throw new HttpsError("not-found", "La cita no existe.");
      const therapyRef = db.doc(`${COLLECTIONS.therapies}/${cleanId(current.terapiaId, "terapia")}`);
      const therapy = (await transaction.get(therapyRef)).data();
      if (!therapy) throw new HttpsError("failed-precondition", "La terapia asociada no existe.");
      const actor = await authorizeTherapyActor(transaction, db, auth, therapy, data.mode || "patient");
      if (actor.mode === "psychologist") {
        await requireCare37(db, (ref) => transaction.get(ref), actor.therapist);
      }
      await assertClosureBookingAllowed(db, (ref) => transaction.get(ref), therapyRef.id);
      if (actor.mode === "patient" && !isOpenAppointment(current.estado)) {
        throw new HttpsError("failed-precondition", "La cita ya no admite cambios del paciente.");
      }
      const recipientUid = actor.mode === "patient" ?
        await therapistRecipient(transaction, db, therapy.terapeutaId) : current.pacienteUid;
      const now = FieldValue.serverTimestamp();
      const next = {
        ...current,
        id: appointmentId,
        notas: cleanText(data.notas === undefined ? current.notas || "" : data.notas),
        version: Number(current.version || 1) + 1,
      };
      if (actor.mode !== "patient") {
        const meetingUrl = cleanText(data.meetingUrl === undefined ? current.meetingUrl || "" : data.meetingUrl, 600);
        if (meetingUrl) {
          let url;
          try {
            url = new URL(meetingUrl);
          } catch (error) {
            throw new HttpsError("invalid-argument", "Ingresa un enlace de sesión válido.");
          }
          if (url.protocol !== "https:") {
            throw new HttpsError("invalid-argument", "El enlace de sesión debe usar HTTPS.");
          }
        }
        next.meetingProvider = cleanText(data.meetingProvider === undefined ? current.meetingProvider || "" : data.meetingProvider, 80);
        next.meetingUrl = meetingUrl;
      }
      transaction.update(appointmentRef, {
        notas: next.notas,
        meetingProvider: next.meetingProvider || "",
        meetingUrl: next.meetingUrl || "",
        meetingUrlUpdatedAt: actor.mode === "patient" ? current.meetingUrlUpdatedAt || null : now,
        version: next.version,
        updatedAt: now,
      });
      transaction.update(therapyRef, {
        citas: replaceAppointmentSummary(therapy.citas, appointmentId, appointmentSummary(next)),
        updatedAt: now,
      });
      const meetingChanged = next.meetingUrl !== current.meetingUrl;
      setEventAndNotification(transaction, db, {
        appointment: next,
        actorUid: auth.uid,
        recipientUid,
        type: meetingChanged ? "appointment_meeting_link_updated" : "appointment_updated",
        title: meetingChanged ? "Enlace de sesión actualizado" : "Cita actualizada",
        message: meetingChanged ? "El enlace de la sesión ya está disponible." : "Se actualizaron los datos de la cita.",
        requestId: data.requestId,
      });
      const result = {appointmentId, therapyId: therapyRef.id, appointment: next};
      transaction.create(opRef, {fingerprint: fingerprint({action: "updateAppointmentDetails", data}), type: "details", actorUid: auth.uid, result, createdAt: now});
      return result;
    });
  } catch (error) {
    throw mapDomainError(error);
  }
}

async function changeTherapyStatus(request) {
  const auth = requireAuth(request);
  const data = request.data || {};
  const db = firestoreAdmin.getFirestore();
  const therapyId = cleanId(data.therapyId || data.terapiaId, "terapia");
  const status = cleanText(data.status || data.estado, 20).toLowerCase();
  if (!["activo", "pausado", "cancelado"].includes(status)) {
    throw new HttpsError("invalid-argument", "El estado de terapia no es válido.");
  }
  const opRef = operationRef(db, auth.uid, data.requestId);
  const therapyRef = db.doc(`${COLLECTIONS.therapies}/${therapyId}`);

  return db.runTransaction(async (transaction) => {
    const operation = await transaction.get(opRef);
    if (operation.exists) {
      if (operation.data().fingerprint !== fingerprint({action: "changeTherapyStatus", data})) {
        throw new HttpsError("already-exists", "El identificador de reintento corresponde a otra operación.");
      }
      return operation.data().result;
    }
    const therapy = (await transaction.get(therapyRef)).data();
    if (!therapy) throw new HttpsError("not-found", "La terapia no existe.");
    const actor = await authorizeTherapyActor(transaction, db, auth, therapy, data.mode || "patient");
    if (!["patient", "admin"].includes(actor.mode)) {
      throw new HttpsError("permission-denied", "El profesional no puede cambiar este estado por el paciente.");
    }
    if ((therapy.citas || []).some((item) => isOpenAppointment(item.estado))) {
      throw new HttpsError(
          "failed-precondition",
          "Primero reprograma o cancela la cita abierta. El cambio de terapia no cancela citas silenciosamente.",
      );
    }
    if (status === "activo" && therapy.estado !== "activo") {
      await enforcePrivacyBooking(db, transaction, therapy.pacienteUid, therapy.terapeutaId);
      const capacityGuard = await readActiveTherapyGuard(transaction, db, therapy.pacienteUid);
      const activeSnapshot = await transaction.get(activeTherapiesQuery(db, therapy.pacienteUid));
      assertActiveTherapyCapacity(activeSnapshot);
      markActiveTherapyAddition(transaction, capacityGuard);
    }
    const now = FieldValue.serverTimestamp();
    if (status !== therapy.estado) {
      stopDiaryReminder(transaction, db, therapy.pacienteUid, therapyId);
    }
    transaction.update(therapyRef, {estado: status, updatedAt: now});
    transaction.create(db.collection("longitudinal_history").doc(), {
      pacienteUid: therapy.pacienteUid,
      terapeutaId: therapy.terapeutaId,
      terapeutaNombre: therapy.terapeutaNombre || "",
      terapiaId: therapyId,
      sourceId: therapyId,
      sourceType: "therapy",
      eventType: `therapy_${status}`,
      title: status === "activo" ? "Terapia reactivada" : status === "pausado" ? "Terapia pausada" : "Terapia cancelada",
      summary: cleanText(data.reason || "", 500),
      visibility: "patient",
      createdBy: auth.uid,
      occurredAt: new Date().toISOString(),
      createdAt: now,
    });
    const result = {therapyId, status};
    transaction.create(opRef, {fingerprint: fingerprint({action: "changeTherapyStatus", data}), type: "therapy_status", actorUid: auth.uid, result, createdAt: now});
    return result;
  });
}

async function startRegularTherapy(request) {
  const auth = requireAuth(request);
  const data = request.data || {};
  const id = cleanId(data.therapyId, "terapia");
  const approach = cleanText(data.approach, 80);
  if (!approach) throw new HttpsError("invalid-argument", "Indica el tipo de terapia acordado.");
  const db = firestoreAdmin.getFirestore();
  const therapyRef = db.doc(`terapias/${id}`);
  const opRef = operationRef(db, auth.uid, data.requestId);
  const signature = fingerprint({action: "startRegularTherapy", data});
  return db.runTransaction(async (tx) => {
    const currentOp = await tx.get(opRef);
    if (currentOp.exists) {
      if (currentOp.data().fingerprint !== signature) throw new HttpsError("already-exists", "Ese identificador corresponde a otra operación.");
      return currentOp.data().result;
    }
    const therapy = (await tx.get(therapyRef)).data();
    if (!therapy) throw new HttpsError("not-found", "La terapia no existe.");
    const actor = await authorizeTherapyActor(tx, db, auth, therapy, "psychologist");
    if (actor.user?.accountStatus === "suspended") throw new HttpsError("permission-denied", "Tu cuenta no está habilitada.");
    assertCanStartRegular(therapy);
    const now = FieldValue.serverTimestamp();
    tx.update(therapyRef, {etapaTerapeutica: REGULAR, tipoTerapiaAcordado: approach,
      etapaExploratoriaTerminadaEn: now, updatedAt: now});
    tx.create(db.collection("longitudinal_history").doc(), {
      pacienteUid: therapy.pacienteUid, terapeutaId: therapy.terapeutaId, terapeutaNombre: therapy.terapeutaNombre || "",
      terapiaId: id, sourceId: id, sourceType: "therapy", eventType: "therapy_exploration_completed",
      title: "Terminó la etapa exploratoria", summary: "", visibility: "patient",
      createdBy: auth.uid, occurredAt: new Date().toISOString(), createdAt: now,
    });
    const result = {therapyId: id, etapaTerapeutica: REGULAR};
    tx.create(opRef, {fingerprint: signature, type: "therapy_stage", actorUid: auth.uid, result, createdAt: now});
    return result;
  });
}

async function manageAvailability(request) {
  const auth = requireAuth(request);
  const data = request.data || {};
  assertAgendaZone(data);
  const db = firestoreAdmin.getFirestore();
  const therapistId = cleanId(data.therapistId, "profesional");
  const opRef = operationRef(db, auth.uid, data.requestId);
  const therapistRef = db.doc(`therapists/${therapistId}`);
  const slotRef = data.action === "close" ?
    db.doc(`therapist_availability/${cleanId(data.slotId, "bloque")}`) :
    db.collection("therapist_availability").doc();
  return db.runTransaction(async (transaction) => {
    const user = (await transaction.get(db.doc(`users/${auth.uid}`))).data() || {};
    const therapist = (await transaction.get(therapistRef)).data();
    const mode = cleanMode(data.mode);
    if (!therapist || mode !== "psychologist" ||
        !hasPsychologistRole(user) || therapist.uid !== auth.uid) {
      throw new HttpsError("permission-denied", "No puedes gestionar esta disponibilidad.");
    }
    const operation = await transaction.get(opRef);
    if (operation.exists) {
      if (operation.data().fingerprint !== fingerprint({action: "manageAvailability", data})) {
        throw new HttpsError("already-exists", "El identificador de reintento corresponde a otra operación.");
      }
      return operation.data().result;
    }
    const now = FieldValue.serverTimestamp();
    let result;
    if (data.action === "close") {
      const slot = (await transaction.get(slotRef)).data();
      if (!slot || slot.therapistId !== therapistId || slot.status !== "available") {
        throw new HttpsError("failed-precondition", "Solo puedes cerrar un bloque disponible.");
      }
      transaction.update(slotRef, {status: "closed", updatedAt: now});
      result = {id: slotRef.id, status: "closed"};
    } else {
      if (data.action !== "create" || therapist.activo === false) {
        throw new HttpsError("failed-precondition", "El profesional no puede abrir disponibilidad.");
      }
      const schedule = readManualSchedule({fecha: data.date, hora: data.startTime, timeZone: data.timeZone});
      const start = schedule.startAt.toDate();
      const end = new Date(start.getTime() + 60 * 60000);
      const slots = await transaction.get(db.collection("therapist_availability").where("therapistId", "==", therapistId));
      if (slots.docs.some((doc) => {
        const slot = doc.data();
        const existing = resolveSchedule(slot).start;
        return slot.status !== "closed" && existing && existing < end &&
          existing.getTime() + Number(slot.durationMinutes || 60) * 60000 > start.getTime();
      })) throw new HttpsError("already-exists", "Ya existe un bloque que se superpone con ese horario.");
      const endWall = wallParts(end);
      const modality = cleanText(data.modality || "Remoto", 80);
      const config = (await transaction.get(bookingOffersRef(db, therapistId))).data();
      const key = cleanText(data.bookingOfferKey || "", 128);
      const offer = config || key ? resolveOffer(config, key, modality) : null;
      if (explorationEnabled()) {
        if (!offer) throw new HttpsError("failed-precondition", "Configura una tarifa exploratoria y regular antes de abrir horarios.");
        resolveOffer(config, key, modality, EXPLORATION);
      }
      if (offer && !modalityMatches(therapist.modalidades || [], modality)) {
        throw new HttpsError("failed-precondition", "La modalidad no está habilitada en tu perfil.");
      }
      const location = offer?.location || (normalizeModality(modality) === "remoto" ?
        "Terapia Online" : cleanText(data.location || "", 300));
      const slot = {
        therapistId, date: schedule.fecha, startTime: schedule.hora,
        endDate: endWall.date, endTime: endWall.time, durationMinutes: 60,
        timeZone: DEFAULT_TIME_ZONE, startAt: schedule.startAt, startAtIso: schedule.startAtIso,
        modality, location, ...(offer ? {bookingOfferKey: key} : {}),
        ...(offer?.districtKey ? {bookingDistrictKey: offer.districtKey} : {}), status: "available",
        createdBy: auth.uid, createdAt: now, updatedAt: now,
      };
      transaction.create(slotRef, slot);
      result = {id: slotRef.id, status: "available", startAtIso: schedule.startAtIso};
    }
    // Serialize concurrent creates (including query phantoms) for this therapist.
    transaction.update(therapistRef, {availabilityVersion: Number(therapist.availabilityVersion || 0) + 1});
    transaction.create(opRef, {fingerprint: fingerprint({action: "manageAvailability", data}), type: "availability", result, actorUid: auth.uid, createdAt: now});
    return result;
  });
}

module.exports = {
  appointmentSummary,
  authorizeTherapyActor,
  manageAvailability,
  changeAppointmentStatus,
  changeTherapyStatus,
  startRegularTherapy,
  reserveAppointment,
  getReschedulePaymentPreview,
  manageRescheduleQA,
  rescheduleAppointment,
  updateAppointmentDetails,
  setEventAndNotification,
};
