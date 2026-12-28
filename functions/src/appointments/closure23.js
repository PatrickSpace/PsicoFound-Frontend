const {requireCare37} = require("../onboarding/formalization37Agreement");
const {getFirestore, Timestamp} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {authorizeTherapyActor, appointmentSummary} =
  require("./appointmentHandlers");
const {replaceAppointmentSummary} = require("./appointmentDomain");
const {readClosureEvidence, validId} = require("./presence23");
const {normalizeModality} = require("../matching/modality");
const {resolveSchedule} = require("./schedulePolicy.mjs");
const {blockRef} = require("../accounts/privacy17Gate");
const {queueClosureReminder23, closureReminders23Enabled, closureReminderRef} =
  require("../notifications/closureReminders23");
const {project, closureCollection, lockCollection, localClosure23Enabled,
  localClosureExpiry23Enabled} = require("./closure23Gate");

const responseWindowMs = 48 * 60 * 60_000;
function statusView(row, mode, now, canDeclare = false) {
  if (!row) {
    return {state: "not_declared", settlementEligible: false,
      allowedActions: canDeclare && mode === "psychologist" ? ["declare"] : []};
  }
  const legacyUnconfirmed = row.state === "eligible" &&
    row.reason === "window_expired" &&
    row.patientDecision?.action !== "confirm";
  const canRespond = mode === "patient" && !row.patientDecision &&
    !legacyUnconfirmed &&
    ["pending_confirmation", "review_required"].includes(row.state);
  return {
    state: legacyUnconfirmed ? "review_required" : row.state,
    reason: row.reason,
    closedAtMs: row.closedAtMs,
    deadlineAtMs: row.deadlineAtMs,
    settlementEligible: row.state === "eligible" && !legacyUnconfirmed,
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
    const subject = await readClosureSubject(tx, db, appointmentId);
    if (!subject) throw unavailable();
    const {appointment, therapy, therapyRef} = subject;
    const {therapist} = await authorizeTherapyActor(
        tx, db, auth, therapy, mode,
    );
    if (declare) await requireCare37(db, (ref) => tx.get(ref), therapist);
    const scope = await readClosureScope(tx, db, subject, therapist);
    if (!scope) throw unavailable();
    const {startAtMs} = scope;
    const ref = db.doc(`${closureCollection}/${appointmentId}`);
    const current = (await tx.get(ref)).data();
    if (current && !sameClosureScope(current, therapyRef.id, scope)) {
      throw unavailable();
    }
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

    const evidence = await closureEvidence(
        tx, db, appointmentId, subject, scope, current, now,
    );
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
      queueClosureReminder23(tx, db, appointmentId, row);
      return statusView(row, mode, now);
    }

    const next = advanceClosure(tx, current, {
      ...subject, ref, lockRef, evidence, now,
      decisionAction: decision ? action : null,
    });
    return statusView(next, mode, now);
  });
}

async function readClosureSubject(tx, db, appointmentId) {
  if (!validId(appointmentId)) return null;
  const appointmentRef = db.doc(`citas/${appointmentId}`);
  const appointment = (await tx.get(appointmentRef)).data();
  if (!validId(appointment?.terapiaId)) return null;
  const therapyRef = db.doc(`terapias/${appointment.terapiaId}`);
  const therapy = (await tx.get(therapyRef)).data();
  if (!validId(therapy?.pacienteUid) || !validId(therapy.terapeutaId) ||
      therapy.pacienteUid !== appointment.pacienteUid ||
      therapy.terapeutaId !== appointment.terapeutaId) return null;
  return {appointmentRef, appointment, therapyRef, therapy};
}

async function readClosureScope(tx, db, subject, actorTherapist) {
  const {appointment, therapy} = subject;
  const therapist = actorTherapist ?? (await tx.get(db.doc(
      `therapists/${therapy.terapeutaId}`,
  ))).data();
  const block = (await tx.get(blockRef(
      db, therapy.pacienteUid, therapy.terapeutaId,
  ))).data();
  if (!validId(therapist?.uid) || therapist.uid === therapy.pacienteUid ||
      therapist.activo === false || block?.blocked === true) return null;
  return {
    startAtMs: resolveSchedule(appointment).start?.getTime() ?? null,
    modality: normalizeModality(appointment.modalidad),
    patientUid: therapy.pacienteUid, therapistId: therapy.terapeutaId,
    professionalUid: therapist.uid,
  };
}

function sameClosureScope(row, therapyId, scope) {
  return row.therapyId === therapyId && row.patientUid === scope.patientUid &&
    row.professionalUid === scope.professionalUid &&
    row.therapistId === scope.therapistId;
}

function closureEvidence(tx, db, id, {appointment, therapy}, scope, row, now) {
  const matchingAppointment = therapy.estado === "activo" &&
    appointment.estado === "confirmada" && (!row ||
      (Number(appointment.version || 1) === row.appointmentVersion &&
       scope.startAtMs === row.startAtMs && scope.modality === row.modality));
  if (matchingAppointment && scope.startAtMs !== null &&
      ["remoto", "presencial"].includes(scope.modality)) {
    return readClosureEvidence(tx, db, id, scope, now);
  }
  return {state: "review_required", reason: "appointment_inconsistent"};
}

function advanceClosure(tx, current, {
  ref, lockRef, evidence, now, decisionAction = null,
  appointment, appointmentRef, therapy, therapyRef,
}) {
  const canRespond = !current.patientDecision;
  const patientDecision = canRespond && decisionAction ?
    {action: decisionAction, atMs: now} : current.patientDecision;
  const pending = !patientDecision &&
    evidence.state !== "review_required";
  const alreadyInReview = current.state === "review_required" &&
    patientDecision === current.patientDecision;
  if (pending || alreadyInReview) return current;

  const eligible = current.state === "pending_confirmation" &&
    evidence.state === "both_present" && patientDecision?.action === "confirm";
  const outcome = "patient_confirmed";
  const next = {
    ...current, patientDecision,
    state: eligible ? "eligible" : "review_required",
    reason: patientDecision?.action === "dispute" ? "patient_dispute" :
      current.reason ?? (eligible ? outcome :
        evidence.reason ?? "insufficient_evidence"),
  };
  tx.set(ref, next);
  if (closureReminders23Enabled()) {
    tx.delete(closureReminderRef(ref.firestore, ref.id));
  }
  if (eligible) {
    const update = {
      estado: "realizada", version: Number(appointment.version || 1) + 1,
      completedBy: current.professionalUid,
      completedAt: Timestamp.fromMillis(current.closedAtMs),
      updatedAt: Timestamp.fromMillis(now),
    };
    const summary = appointmentSummary({
      ...appointment, ...update, id: appointmentRef.id,
    });
    tx.update(appointmentRef, update);
    tx.update(therapyRef, {
      citas: replaceAppointmentSummary(
          therapy.citas, appointmentRef.id, summary,
      ),
      updatedAt: update.updatedAt,
    });
    tx.delete(lockRef);
  }
  return next;
}

async function expireAppointmentClosure23(db, appointmentId, now) {
  if (!localClosureExpiry23Enabled() || db.projectId !== project) {
    throw new HttpsError("failed-precondition",
        "Vencimiento solo en QA local.");
  }
  if (!Number.isSafeInteger(now) || now < 0) {
    throw new TypeError("Invalid QA expiry time.");
  }
  return db.runTransaction(async (tx) => {
    const ref = db.doc(`${closureCollection}/${appointmentId}`);
    const current = (await tx.get(ref)).data();
    if (current?.state !== "pending_confirmation" ||
        !Number.isSafeInteger(current.deadlineAtMs) ||
        current.deadlineAtMs > now) return "skipped";

    const subject = await readClosureSubject(tx, db, appointmentId);
    const scope = subject && await readClosureScope(tx, db, subject);
    let evidence = {
      state: "review_required", reason: "appointment_inconsistent",
    };
    let lockRef;
    if (scope && sameClosureScope(current, subject.therapyRef.id, scope)) {
      lockRef = db.doc(`${lockCollection}/${subject.therapyRef.id}`);
      const lock = await tx.get(lockRef);
      const validWindow = Number.isSafeInteger(current.closedAtMs) &&
        current.closedAtMs >= scope.startAtMs &&
        current.deadlineAtMs === current.closedAtMs + responseWindowMs;
      const decision = current.patientDecision;
      const validDecision = decision == null ||
        (["confirm", "dispute"].includes(decision.action) &&
         Number.isSafeInteger(decision.atMs) &&
         decision.atMs >= current.closedAtMs &&
         decision.atMs < current.deadlineAtMs);
      if (lock.get("appointmentId") === appointmentId && validWindow &&
          validDecision && current.reason === null) {
        evidence = await closureEvidence(
            tx, db, appointmentId, subject, scope, current, now,
        );
      } else if (!lock.exists) {
        tx.create(lockRef, {appointmentId});
      }
    }
    const next = advanceClosure(tx, current, {
      ...subject, ref, lockRef, evidence, now,
    });
    return next.state === "pending_confirmation" ? "skipped" : next.state;
  }, {maxAttempts: 3});
}

async function pendingClosureReminder23(tx, db, id, closedAtMs, now) {
  if (!closureReminders23Enabled() ||
      db.projectId !== project || !validId(id)) return null;
  const row = (await tx.get(db.doc(`${closureCollection}/${id}`))).data();
  if (row?.state !== "pending_confirmation" || row.patientDecision !== null ||
      row.reason !== null || row.closedAtMs !== closedAtMs ||
      row.deadlineAtMs !== closedAtMs + responseWindowMs ||
      now < closedAtMs || now >= row.deadlineAtMs) return null;

  const subject = await readClosureSubject(tx, db, id);
  if (!subject || subject.therapy.estado !== "activo" ||
      subject.appointment.estado !== "confirmada" ||
      Number(subject.appointment.version || 1) !== row.appointmentVersion) {
    return null;
  }
  const scope = await readClosureScope(tx, db, subject);
  if (!scope || !sameClosureScope(row, subject.therapyRef.id, scope) ||
      row.startAtMs !== scope.startAtMs || row.modality !== scope.modality) {
    return null;
  }
  const lock = await tx.get(db.doc(
      `${lockCollection}/${subject.therapyRef.id}`,
  ));
  return lock.get("appointmentId") === id ?
    {recipientUid: scope.patientUid, therapyId: subject.therapyRef.id} : null;
}

function unavailable() {
  return new HttpsError("permission-denied", "Cierre de cita no disponible.");
}

module.exports = {manageAppointmentClosure23, expireAppointmentClosure23,
  pendingClosureReminder23};
