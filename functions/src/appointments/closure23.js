const {getFirestore, Timestamp} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {authorizeTherapyActor, appointmentSummary} =
  require("./appointmentHandlers");
const {replaceAppointmentSummary} = require("./appointmentDomain");
const {readClosureEvidence, validId} = require("./presence23");
const {normalizeModality} = require("../matching/modality");
const {resolveSchedule} = require("./schedulePolicy.mjs");
const {blockRef} = require("../accounts/privacy17Gate");
const {project, closureCollection, lockCollection, localClosure23Enabled} =
  require("./closure23Gate");

const responseWindowMs = 48 * 60 * 60_000;
function statusView(row, mode, now, canDeclare = false) {
  if (!row) {
    return {state: "not_declared", settlementEligible: false,
      allowedActions: canDeclare && mode === "psychologist" ? ["declare"] : []};
  }
  const canRespond = mode === "patient" && !row.patientDecision &&
    now < row.deadlineAtMs &&
    ["pending_confirmation", "review_required"].includes(row.state);
  return {
    state: row.state,
    reason: row.reason,
    closedAtMs: row.closedAtMs,
    deadlineAtMs: row.deadlineAtMs,
    settlementEligible: row.state === "eligible",
    allowedActions: canRespond ? ["confirm", "dispute"] : [],
  };
}

async function manageAppointmentClosure23(request, {clock = Date.now} = {}) {
  const db = getFirestore();
  if (!localClosure23Enabled() || db.projectId !== project) {
    throw new HttpsError("failed-precondition", "Cierre solo en QA local.");
  }
  const {auth} = request;
  if (!auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const data = request.data ?? {};
  const {appointmentId, mode, action, expectedVersion} = data;
  const declare = action === "declare";
  const decision = ["confirm", "dispute"].includes(action);
  const keys = ["appointmentId", "mode", "action",
    ...(declare ? ["expectedVersion"] : [])];
  if (!validId(appointmentId) ||
      !(declare || decision || action === "status") ||
      Object.keys(data).some((key) => !keys.includes(key)) ||
      (declare && !Number.isSafeInteger(expectedVersion))) {
    throw new HttpsError("invalid-argument", "Revisa los datos del cierre.");
  }
  if (!["patient", "psychologist"].includes(mode) ||
      (declare && mode !== "psychologist") ||
      (decision && mode !== "patient")) {
    throw new HttpsError("permission-denied",
        "No puedes realizar esta acción.");
  }
  return db.runTransaction(async (tx) => {
    const now = clock();
    const appointmentRef = db.doc(`citas/${appointmentId}`);
    const appointment = (await tx.get(appointmentRef)).data();
    if (!validId(appointment?.terapiaId)) throw unavailable();
    const therapyRef = db.doc(`terapias/${appointment.terapiaId}`);
    const therapy = (await tx.get(therapyRef)).data();
    if (!validId(therapy?.pacienteUid) || !validId(therapy.terapeutaId) ||
        therapy.pacienteUid !== appointment.pacienteUid ||
        therapy.terapeutaId !== appointment.terapeutaId) throw unavailable();
    const {therapist: actorTherapist} =
      await authorizeTherapyActor(tx, db, auth, therapy, mode);
    const therapist = actorTherapist ?? (await tx.get(db.doc(
        `therapists/${therapy.terapeutaId}`,
    ))).data();
    const block = (await tx.get(blockRef(
        db, therapy.pacienteUid, therapy.terapeutaId,
    ))).data();
    if (!validId(therapist?.uid) || therapist.uid === therapy.pacienteUid ||
        therapist.activo === false || block?.blocked === true) {
      throw unavailable();
    }

    const ref = db.doc(`${closureCollection}/${appointmentId}`);
    const current = (await tx.get(ref)).data();
    const startAtMs = resolveSchedule(appointment).start?.getTime() ?? null;
    const scope = {
      startAtMs, modality: normalizeModality(appointment.modalidad),
      patientUid: therapy.pacienteUid, therapistId: therapy.terapeutaId,
      professionalUid: therapist.uid,
    };
    if (current && (current.therapyId !== therapyRef.id ||
        current.patientUid !== scope.patientUid ||
        current.professionalUid !== scope.professionalUid ||
        current.therapistId !== scope.therapistId)) throw unavailable();
    if (!current && action === "status") {
      const canDeclare = mode === "psychologist" &&
        therapy.estado === "activo" && appointment.estado === "confirmada" &&
        (startAtMs === null || now >= startAtMs) &&
        !(await tx.get(db.doc(`${lockCollection}/${therapyRef.id}`))).exists;
      return statusView(null, mode, now, canDeclare);
    }
    if (!current && !declare) {
      throw new HttpsError("failed-precondition",
          "La cita aún no tiene cierre.");
    }
    if (current && declare) {
      if (current.appointmentVersion !== expectedVersion) {
        throw new HttpsError("aborted",
            "La cita cambió. Actualiza antes de cerrar.");
      }
      return statusView(current, mode, now);
    }
    if (current?.state === "eligible") return statusView(current, mode, now);

    const lockRef = db.doc(`${lockCollection}/${therapyRef.id}`);
    const lock = (await tx.get(lockRef)).data();
    if (current ? lock?.appointmentId !== appointmentId : lock) {
      throw new HttpsError("failed-precondition",
          "La terapia tiene un cierre por revisar.");
    }
    const version = Number(appointment.version || 1);
    const canClose = therapy.estado === "activo" &&
      appointment.estado === "confirmada";
    if (declare && (!canClose || version !== expectedVersion ||
        (startAtMs !== null && now < startAtMs))) {
      throw new HttpsError("failed-precondition",
          "Esta cita aún no admite cierre.");
    }

    const matchingAppointment = canClose && (!current ||
      (version === current.appointmentVersion &&
       startAtMs === current.startAtMs && scope.modality === current.modality));
    let evidence = {
      state: "review_required", reason: "appointment_inconsistent",
    };
    if (matchingAppointment && startAtMs !== null &&
        ["remoto", "presencial"].includes(scope.modality)) {
      evidence = await readClosureEvidence(tx, db, appointmentId, scope, now);
    }
    if (!current) {
      const review = evidence.state === "review_required";
      const row = {
        ...scope, therapyId: therapyRef.id, appointmentVersion: version,
        state: review ? "review_required" : "pending_confirmation",
        reason: review ? evidence.reason : null,
        closedAtMs: now, deadlineAtMs: now + responseWindowMs,
        patientDecision: null,
      };
      tx.create(ref, row);
      tx.create(lockRef, {appointmentId});
      return statusView(row, mode, now);
    }

    const expired = now >= current.deadlineAtMs;
    const patientDecision = !expired && decision && !current.patientDecision ?
      {action, atMs: now} : current.patientDecision;
    const pending = !patientDecision && !expired &&
      evidence.state !== "review_required";
    const alreadyInReview = current.state === "review_required" &&
      patientDecision === current.patientDecision;
    if (pending || alreadyInReview) {
      return statusView(current, mode, now);
    }
    const eligible = current.state === "pending_confirmation" &&
      evidence.state === "both_present" &&
      patientDecision?.action !== "dispute";
    const outcome = patientDecision ? "patient_confirmed" : "window_expired";
    const next = {
      ...current, patientDecision,
      state: eligible ? "eligible" : "review_required",
      reason: patientDecision?.action === "dispute" ? "patient_dispute" :
        current.reason ?? (eligible ? outcome :
          evidence.reason ?? "insufficient_evidence"),
    };
    tx.set(ref, next);
    if (eligible) {
      const update = {
        estado: "realizada", version: version + 1,
        completedBy: current.professionalUid,
        completedAt: Timestamp.fromMillis(current.closedAtMs),
        updatedAt: Timestamp.fromMillis(now),
      };
      const summary = appointmentSummary({
        ...appointment, ...update, id: appointmentId,
      });
      tx.update(appointmentRef, update);
      tx.update(therapyRef, {
        citas: replaceAppointmentSummary(therapy.citas, appointmentId, summary),
        updatedAt: update.updatedAt,
      });
      tx.delete(lockRef);
    }
    return statusView(next, mode, now);
  });
}

function unavailable() {
  return new HttpsError("permission-denied", "Cierre de cita no disponible.");
}

module.exports = {manageAppointmentClosure23};
