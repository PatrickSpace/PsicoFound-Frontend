const {requireCare37} = require("../onboarding/formalization37Agreement");
const {getFirestore, Timestamp} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {authorizeTherapyActor} = require("./appointmentHandlers");
const {resolveSchedule} = require("./schedulePolicy.mjs");
const {normalizeModality} = require("../matching/modality");
const {blockRef} = require("../accounts/privacy17Gate");

const {project, localPresence23Enabled} = require("./closure23Gate");
const graceMs = 15 * 60_000;

function validId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(value) &&
    !/^__.*__$/.test(value);
}

function denied() {
  return new HttpsError("permission-denied", "Presencia no disponible.");
}

function review(reason) {
  return {state: "review_required", reason, settlementBlocked: true};
}

function projectPresence(window, scope, now) {
  const {startAtMs} = scope;
  const endsAtMs = startAtMs + graceMs;
  const hasPatient = Boolean(window?.patient);
  const hasProfessional = Boolean(window?.psychologist);
  const invalid = [window?.patient, window?.psychologist].some((mark) => {
    if (!mark) return false;
    const recorded = mark.recordedAt?.toMillis?.();
    return !Number.isSafeInteger(recorded) ||
      recorded < startAtMs || recorded > endsAtMs;
  });
  const base = {startAtMs, endsAtMs, settlementBlocked: true};
  if (window && (invalid ||
      Object.keys(scope).some((key) => window[key] !== scope[key]))) {
    return {...base, ...review("conflicting_evidence")};
  }
  if (hasPatient && hasProfessional) return {...base, state: "both_present"};
  if (now > endsAtMs) {
    return {...base, ...review(hasPatient || hasProfessional ?
      "one_sided_evidence" : "no_presence_evidence")};
  }
  return {...base, state: now < startAtMs ? "pending" : "collecting"};
}

async function manageAppointmentPresence23(request, {now = Date.now} = {}) {
  if (!localPresence23Enabled()) {
    throw new HttpsError("failed-precondition", "Presencia solo en QA local.");
  }
  const {auth} = request;
  const data = request.data ?? {};
  if (!auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const {appointmentId, mode, action, expectedStartAtMs} = data;
  if (mode === "admin") throw denied();
  const keys = ["appointmentId", "mode", "action",
    ...(action === "present" ? ["expectedStartAtMs"] : [])];
  if (!validId(appointmentId) || !["patient", "psychologist"].includes(mode) ||
      !["status", "present"].includes(action) ||
      Object.keys(data).some((key) => !keys.includes(key)) ||
      (action === "present" && !Number.isSafeInteger(expectedStartAtMs))) {
    throw new HttpsError("invalid-argument",
        "Revisa el registro de presencia.");
  }
  const db = getFirestore();
  if (db.projectId !== project) throw denied();
  const recordedMs = now();
  return db.runTransaction(async (tx) => {
    const appointment = (await tx.get(db.doc(`citas/${appointmentId}`))).data();
    if (!validId(appointment?.terapiaId)) throw denied();
    const therapy = (await tx.get(db.doc(
        `terapias/${appointment.terapiaId}`,
    ))).data();
    if (!therapy || !validId(therapy.terapeutaId) ||
        !validId(therapy.pacienteUid) ||
        appointment.pacienteUid !== therapy.pacienteUid ||
        appointment.terapeutaId !== therapy.terapeutaId ||
        (action === "present" && therapy.estado !== "activo")) throw denied();
    const actor = await authorizeTherapyActor(tx, db, auth, therapy, mode);
    const therapist = actor.therapist ?? (await tx.get(db.doc(
        `therapists/${therapy.terapeutaId}`,
    ))).data();
    const block = await tx.get(blockRef(
        db, therapy.pacienteUid, therapy.terapeutaId,
    ));
    if (!validId(therapist?.uid) || therapist.activo === false ||
        block.get("blocked") === true) throw denied();

    if (action === "present") {
      await requireCare37(db, (ref) => tx.get(ref), therapist);
    }
    const modality = normalizeModality(appointment.modalidad);
    if (!["remoto", "presencial"].includes(modality)) {
      throw new HttpsError("failed-precondition", "Modalidad por revisar.");
    }
    const startAtMs = resolveSchedule(appointment).start?.getTime();
    if (startAtMs === undefined) {
      if (action === "status") return review("schedule_unresolved");
      throw new HttpsError("failed-precondition", "Horario por revisar.");
    }
    if (action === "present" && expectedStartAtMs !== startAtMs) {
      throw new HttpsError("aborted", "El horario de la cita cambió.");
    }
    const scope = {
      startAtMs, patientUid: therapy.pacienteUid,
      therapistId: therapy.terapeutaId,
      professionalUid: therapist.uid, modality,
    };
    const ref = db.collection("appointment_presence_23_qa").doc(appointmentId)
        .collection("windows").doc(String(startAtMs));
    const window = (await tx.get(ref)).data();
    const result = projectPresence(window, scope, recordedMs);
    if (result.reason === "conflicting_evidence") return result;
    const previous = window?.[mode]?.recordedAt;
    if (action === "status" || previous) {
      return {...result, recordedAtMs: previous?.toMillis() ?? null};
    }
    if (appointment.estado !== "confirmada" || result.state !== "collecting") {
      throw new HttpsError("failed-precondition",
          "La cita no admite un registro de presencia en este momento.");
    }
    const next = {...scope, ...window,
      [mode]: {recordedAt: Timestamp.fromMillis(recordedMs)}};
    tx.set(ref, next);
    return {...projectPresence(next, scope, recordedMs),
      recordedAtMs: recordedMs};
  });
}

async function readClosureEvidence(tx, db, id, scope, now) {
  const ref = db.doc(
      `appointment_presence_23_qa/${id}/windows/${scope.startAtMs}`,
  );
  return projectPresence((await tx.get(ref)).data(), scope, now);
}

module.exports = {localPresence23Enabled, manageAppointmentPresence23,
  readClosureEvidence, validId};
