const {createHash, randomUUID} = require("node:crypto");
const {getApp} = require("firebase-admin/app");
const {
  FieldValue, getFirestore, Timestamp,
} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {requirePatientRole} = require("../accounts/accessPolicy");
const {blockRef} = require("../accounts/privacy17Gate");
const {rolesOf} = require("../accounts/rolesOf");
const {pendingClosureReminder23} = require("../appointments/closure23");
const {
  SCHEDULE_COLLECTION, CLOSURE_MILESTONES_MS,
  closureReminders23Enabled, closureReminderRef,
} = require("./closureReminders23");

const {
  canAccessCrisisNotice28, readCrisisAlertRevision28,
  localCrisisAlerts28Enabled,
} = require("../therapy/crisisAlertConsent28");

const {agendaDate} = require("../appointments/schedulePolicy.mjs");
const {
  diaryReminderRef, diarySchedule, nextDiaryOccurrence, canScheduleDiary,
} = require("./diaryReminder28");
const {caseNoticeCode, caseTitles} = require("./case34Access");

const {PROJECT, localInbox30Enabled, localDiaryReminders28Enabled} =
  require("./notificationCenter30Gate");
const MODES = ["patient", "psychologist"];
const TEMPLATES = Object.freeze({
  urgent: {rank: 0, title: "Aviso urgente de prueba", action: "sessions"},
  important: {rank: 1, title: "Aviso importante de prueba", action: "sessions"},
  general: {rank: 2, title: "Aviso general de prueba", action: "settings"},
});
const SESSION_PATH = {
  patient: "/sesiones", psychologist: "/psicologo/sesiones",
};
const PAGE_SIZE = 25;
const MAX_SCHEDULE_ERRORS = 3;
const MAX_EMAIL_ATTEMPTS = 3;
const MINUTE_MS = 60_000;
const MAX_TIMESTAMP_MS = 253402300799999;
const DEFAULT_REMINDER_POLICY = Object.freeze({
  version: "default-v1", firstMinutes: 15,
  secondMinutes: 60, repeatMinutes: 240,
});
const QA_WEB_ORIGIN = "http://127.0.0.1:5178";
const MAX_MS = 8_640_000_000_000_000;

function denied() {
  return new HttpsError("permission-denied", "Aviso no disponible.");
}

function inbox(app) {
  if (!localInbox30Enabled() || app.options.projectId !== PROJECT) {
    throw new HttpsError("failed-precondition", "Bandeja solo en QA local.");
  }
  return getFirestore(app);
}

function urgentEmailEnabled() {
  return process.env.ENABLE_NOTIFICATION_CENTER_30_URGENT_EMAIL_QA === "true";
}

function scheduleEnabled() {
  return process.env.ENABLE_NOTIFICATION_CENTER_30_SCHEDULE_QA === "true";
}

function remindersEnabled() {
  return process.env.ENABLE_NOTIFICATION_CENTER_30_REMINDERS_QA === "true";
}

function crisisRemindersEnabled() {
  return process.env.ENABLE_NOTIFICATION_CENTER_30_CRISIS_REMINDERS_QA ===
    "true" && remindersEnabled() && localCrisisAlerts28Enabled();
}

function scheduleRef(db, noticeRef, kind) {
  const id = createHash("sha256").update(noticeRef.path + "/" + kind)
      .digest("hex");
  return db.collection(SCHEDULE_COLLECTION).doc(id);
}

function scheduleTime(clock) {
  const nowMs = clock();
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs > MAX_TIMESTAMP_MS) {
    throw new TypeError("Invalid QA clock.");
  }
  return nowMs;
}

// Disabled crisis jobs stay out of the regular due-work scan.
function deadlineField(snapshot) {
  if (snapshot?.get("kind") === "diary28") return "diaryDueAtMs";
  if (snapshot?.get("kind") === "closure23") return "closureDueAtMs";
  return snapshot?.get("crisisReminder") === true ? "crisisDueAtMs" : "dueAtMs";
}

function deadline(snapshot) {
  return snapshot?.get(deadlineField(snapshot));
}

function advanceSchedule(tx, snapshot, dueAtMs = null) {
  if (!snapshot?.exists) return;
  if (dueAtMs === null) {
    tx.delete(snapshot.ref);
  } else {
    tx.update(snapshot.ref, {
      [deadlineField(snapshot)]: dueAtMs, infrastructureErrors: 0,
    });
  }
}

async function readSchedule(tx, db, ref, kind) {
  if (scheduleEnabled()) return tx.get(scheduleRef(db, ref, kind));
  return null;
}

function staleSchedule(job, expected, nowMs) {
  return expected !== undefined &&
    (deadline(job) !== expected || expected > nowMs);
}

function adminCadenceEnabled() {
  return process.env.ENABLE_NOTIFICATION_CENTER_30_ADMIN_CADENCE_QA ===
    "true" && process.env.ENABLE_NOTIFICATION_CENTER_30_REMINDERS_QA ===
    "true";
}

function items(db, uid, mode) {
  return db.collection(`notification_center_qa/${uid}/roles/${mode}/items`);
}

function validateScope(uid, mode) {
  if (typeof uid !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(uid) ||
      /^__.*__$/.test(uid) || !MODES.includes(mode)) {
    throw new HttpsError("invalid-argument", "Perfil inválido.");
  }
}

async function requireInboxRole(tx, db, uid, mode) {
  const [userDoc, patientDoc] = await tx.getAll(
      db.doc(`users/${uid}`), db.doc(`privacy_17_patients/${uid}`),
  );
  const user = userDoc.data();
  const profile = patientDoc.data();
  if (!user || (user.accountStatus && user.accountStatus !== "active") ||
      (profile?.status === "deletion_requested" &&
        profile.receipt?.scope === "whole_account")) throw denied();
  if (mode === "patient") {
    requirePatientRole(user);
    if (profile && profile.status !== "active") throw denied();
  } else if (!rolesOf(user).includes("psychologist")) {
    throw denied();
  }
}

function isDocId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) &&
    !/^__.*__$/.test(value);
}

async function reviewAssignment(tx, db, uid, therapyId, therapy) {
  therapy ??= (await tx.get(db.doc(`terapias/${therapyId}`))).data();
  const therapistId = therapy?.terapeutaId;
  if (therapy?.estado !== "activo" || !isDocId(therapistId)) throw denied();
  const [professionalDoc, profileDoc] = await tx.getAll(
      db.doc(`therapists/${therapistId}`),
      db.doc(`privacy_17_professionals/${therapistId}`),
  );
  const professional = professionalDoc.data();
  const profile = profileDoc.data();
  if (professional?.uid !== uid || professional.activo === false ||
      (profile && !["active", "closing"].includes(profile.status))) {
    throw denied();
  }
  return {therapyId, therapistId};
}

async function requireEmailAssignment(tx, db, uid, mode, therapyId) {
  const therapy = (await tx.get(db.doc(`terapias/${therapyId}`))).data();
  const {pacienteUid, terapeutaId} = therapy || {};
  if (therapy?.estado !== "activo" || !isDocId(pacienteUid) ||
      !isDocId(terapeutaId) || (mode === "patient" && pacienteUid !== uid)) {
    throw denied();
  }
  const [professional, block] = await tx.getAll(
      db.doc(`therapists/${terapeutaId}`),
      blockRef(db, pacienteUid, terapeutaId),
  );
  const professionalUid = professional.get("uid");
  if (!isDocId(professionalUid) || block.get("blocked") === true ||
      (mode === "psychologist" && professionalUid !== uid)) throw denied();
  await requireInboxRole(tx, db, pacienteUid, "patient");
  await requireInboxRole(tx, db, professionalUid, "psychologist");
  await reviewAssignment(tx, db, professionalUid, therapyId, therapy);
  return {therapyId, patientUid: pacienteUid, therapistId: terapeutaId,
    professionalUid};
}

function operationsEnabled() {
  return process.env.ENABLE_NOTIFICATION_CENTER_30_OPERATIONS_QA === "true";
}

// Callers have already enforced the inbox emulator gate.
function operationsRef(db, notice) {
  return operationsEnabled() && notice?.operationsReference ?
    db.collection("notification_center_30_operations_qa")
        .doc(notice.operationsReference) : null;
}

function projectOperations(tx, db, notice, fields, updatedAt) {
  const ref = operationsRef(db, notice);
  if (ref) tx.update(ref, {...fields, updatedAt});
}

function emailRecord(notice, collection, key = "urgent") {
  return notice.collection(collection).doc(key);
}

function orderKey(rank, createdAtMs, id) {
  return `${rank}-${String(MAX_MS - createdAtMs).padStart(16, "0")}-${id}`;
}

function present(doc, mode, access) {
  const value = doc.data();
  const template = TEMPLATES[value.priority];
  return {
    id: doc.id, priority: value.priority,
    ...(value.caseEvent ? {caseCode: access} : {}),
    title: value.caseEvent ? caseTitles[value.case34.kind] :
      value.closureReminder23 ? "Recordatorio de confirmación de sesión" :
      value.diaryReminder28 ? "Recordatorio personal" : template.title,
    actionPath: value.caseEvent ? "/centro-de-casos" :
      value.diaryReminder28 ? "/registro-emocional" :
      template.action === "sessions" ?
      SESSION_PATH[mode] : "/configuracion",
    createdAtMs: value.createdAt.toMillis(),
    readAtMs: value.readAt?.toMillis() ?? null,
    requiresReview: value.priority === "urgent",
    canConfirmReview: mode === "psychologist" && value.priority === "urgent" &&
      Boolean(value.reviewScope) && !value.reviewedAt,
    reviewedAtMs: value.reviewedAt?.toMillis() ?? null,
  };
}

// Internal synthetic generator. No public callable and no free-text payload.
async function enqueueNotification30QA(app, data, nowMs = Date.now()) {
  const db = inbox(app);
  const {eventId, recipientUid, mode, priority, therapyId} = data;
  validateScope(recipientUid, mode);
  const allowedKeys = [
    "eventId", "recipientUid", "mode", "priority", "therapyId",
  ];
  if (Object.keys(data).some((key) => !allowedKeys.includes(key)) ||
      (therapyId !== undefined && (!isDocId(therapyId) ||
        priority !== "urgent")) ||
      typeof eventId !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(eventId) ||
      typeof priority !== "string" || !Object.hasOwn(TEMPLATES, priority) ||
      !Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs > MAX_TIMESTAMP_MS) {
    throw new TypeError("Invalid synthetic notification.");
  }
  return db.runTransaction(async (tx) =>
    (await prepareNotification(tx, db, data, nowMs))());
}

async function prepareNotification(
    tx, db, data, nowMs, alertRevision, closureReminder23 = false,
) {
  const {eventId, recipientUid, mode, priority, therapyId} = data;
  const diaryReminder28 = data.diaryReminder28 === true;
  const crisisAlert = alertRevision !== undefined;
  const id = createHash("sha256").update(eventId).digest("hex");
  const ref = items(db, recipientUid, mode).doc(id);
  await requireInboxRole(tx, db, recipientUid, mode);
  const prior = (await tx.get(ref)).data();
  if (prior) {
    if (prior.priority !== priority ||
        Boolean(prior.closureReminder23) !== closureReminder23 ||
        Boolean(prior.diaryReminder28) !== diaryReminder28 ||
        (prior.reviewScope?.therapyId ?? prior.therapyId) !== therapyId) {
      throw new Error("Conflicting notification event replay.");
    }
    return () => ({id, created: false});
  }
  const queueEmail = !closureReminder23 &&
    therapyId !== undefined && urgentEmailEnabled();
  const scopedPatient = mode === "patient" && therapyId !== undefined;
  const emailScope = (queueEmail || scopedPatient) ?
    await requireEmailAssignment(tx, db, recipientUid, mode, therapyId) :
    null;
  const reviewScope = mode === "psychologist" && therapyId !== undefined ?
    (emailScope ? {therapyId, therapistId: emailScope.therapistId} :
      await reviewAssignment(tx, db, recipientUid, therapyId)) : null;
  const scheduleEmail = queueEmail && scheduleEnabled() &&
    remindersEnabled();
  let crisisReminder = Boolean(crisisAlert && queueEmail && reviewScope &&
    crisisRemindersEnabled());
  let reminderPolicy = null;
  if (queueEmail && reviewScope && (!crisisAlert || crisisReminder)) {
    try {
      if (adminCadenceEnabled()) {
        reminderPolicy = await readAdminReminderPolicy(tx, db);
      } else if (scheduleEmail || crisisReminder) {
        reminderPolicy = await readReminderPolicy(tx, db);
      }
    } catch (error) {
      if (!crisisReminder || !(error instanceof HttpsError) ||
          error.code !== "failed-precondition") throw error;
      // A missing or invalid cadence must not block the initial crisis notice.
      crisisReminder = false;
    }
  }
  const scheduleReminder = scheduleEmail && reviewScope &&
    (!crisisAlert || crisisReminder);
  const operationsReference = !diaryReminder28 && operationsEnabled() ?
    randomUUID() : null;
  const createdAt = Timestamp.fromMillis(nowMs);
  return () => {
    tx.create(ref, {
      ...(crisisAlert ? {crisisAlert, alertRevision} : {}),
      ...(closureReminder23 ? {closureReminder23} : {}),
      ...(diaryReminder28 ? {diaryReminder28} : {}),
      ...(crisisReminder ? {crisisReminder} : {}),
      ...(operationsReference ? {operationsReference} : {}),
      ...(reminderPolicy ? {reminderPolicy} : {}),
      ...(reviewScope ? {reviewScope} : {}),
      ...(mode === "patient" && emailScope ? {therapyId} : {}),
      priority, createdAt, readAt: null,
      orderKey: orderKey(TEMPLATES[priority].rank, nowMs, id),
    });
    const capture = closureReminder23 ? attemptEmailCapture({
      tx, ref, notice: {createdAt, closureReminder23}, mode, key: "closure",
      job: {attempts: 0, reference: randomUUID()},
    }) : null;
    const projection = operationsRef(db, {operationsReference});
    if (projection) {
      tx.create(projection, {
        schemaVersion: 1, priority, recipientRole: mode, createdAt,
        readAt: null, reviewedAt: null,
        reviewState: reviewScope ? "pending" : "not_applicable",
        deliveryState: capture?.status ?? (queueEmail ? "pending" : "web_only"),
        deliveryUpdatedAt: capture?.updatedAt ?? null,
        reminderState: queueEmail && reviewScope &&
            (!crisisAlert || crisisReminder) ?
          "waiting" : "not_applicable",
        reminderStopReason: null,
        remindersCaptured: 0, lastReminderState: null,
        lastReminderCapturedAt: null, nextReminderAtMs: null,
        updatedAt: Timestamp.now(),
      });
    }
    if (queueEmail) {
      tx.create(emailRecord(ref, "email_outbox"), {
        scope: emailScope, reference: randomUUID(),
        status: "pending", attempts: 0,
      });
    }
    if (scheduleEmail) {
      const target = {id, recipientUid, mode, infrastructureErrors: 0};
      tx.create(scheduleRef(db, ref, "email"), {
        ...target, kind: "email", dueAtMs: nowMs,
      });
      if (scheduleReminder) {
        tx.create(scheduleRef(db, ref, "reminder"), {
          ...target, kind: "reminder",
          ...(crisisReminder ? {crisisReminder} : {}),
          [crisisReminder ? "crisisDueAtMs" : "dueAtMs"]:
            nowMs + reminderPolicy.firstMinutes * MINUTE_MS,
        });
      }
    }
    return {id, created: true};
  };
}

// Binds the #30 event to the same transaction as the authorized chat turn.
async function prepareCrisisNotification28QA(access, draftId, revision) {
  if (revision === null ||
      await readCrisisAlertRevision28(access) !== revision) return null;
  const {db, tx, ctx} = access;
  return prepareNotification(tx, db, {
    eventId: `draft-crisis-28-${draftId}`, recipientUid: ctx.professionalUid,
    mode: "psychologist", priority: "urgent", therapyId: ctx.therapyId,
  }, Date.now(), revision);
}

// Internal simulator. The capture and receipt commit together; no transport.
async function captureUrgentEmail30QA(app, {recipientUid, mode, id},
    {simulateFailure = false, clock = Date.now, expectedDueAtMs} = {}) {
  const db = inbox(app);
  if (!urgentEmailEnabled()) {
    throw new HttpsError("failed-precondition", "Correo simulado desactivado.");
  }
  validateScope(recipientUid, mode);
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) {
    throw new HttpsError("invalid-argument", "Identificador inválido.");
  }
  const ref = items(db, recipientUid, mode).doc(id);
  const jobRef = emailRecord(ref, "email_outbox");
  const nowMs = scheduleTime(clock);
  return db.runTransaction(async (tx) => {
    const [noticeDoc, jobDoc] = await tx.getAll(ref, jobRef);
    const work = await readSchedule(tx, db, ref, "email");
    if (staleSchedule(work, expectedDueAtMs, nowMs)) return {status: "stale"};
    const job = jobDoc.data();
    if (!job || !["pending", "retryable"].includes(job.status)) {
      advanceSchedule(tx, work);
      return {status: job?.status ?? "not_queued"};
    }
    if (work?.get("dueAtMs") > nowMs) return {status: "not_due"};
    const notice = noticeDoc.data();
    const suppression = await emailSuppression(
        tx, db, notice, job.scope, recipientUid, mode,
    );
    if (suppression) {
      const updatedAt = Timestamp.now();
      tx.update(jobRef, {status: "suppressed", suppression, updatedAt});
      advanceSchedule(tx, work);
      projectOperations(tx, db, notice, {
        deliveryState: "suppressed", deliveryUpdatedAt: updatedAt,
      }, updatedAt);
      return {status: "suppressed"};
    }
    const outcome = attemptEmailCapture({
      tx, ref, notice, job, mode, simulateFailure,
    });
    tx.update(jobRef, {
      ...outcome, ...(work?.exists ? {scheduleEvaluatedAtMs: nowMs} : {}),
    });
    advanceSchedule(tx, work,
        outcome.status === "retryable" ? nowMs + MINUTE_MS : null);
    projectOperations(tx, db, notice, {
      deliveryState: outcome.status, deliveryUpdatedAt: outcome.updatedAt,
    }, outcome.updatedAt);
    return {status: outcome.status};
  });
}

async function emailSuppression(tx, db, notice, expected, recipientUid, mode) {
  if (notice?.priority !== "urgent") return "notice_unavailable";
  if (!await canAccessCrisisNotice28(tx, db, recipientUid, notice)) {
    return "authorization_changed";
  }
  if (notice.reviewedAt) return "already_reviewed";
  try {
    const scope = await requireEmailAssignment(
        tx, db, recipientUid, mode, expected.therapyId,
    );
    if (scope.patientUid !== expected.patientUid ||
        scope.therapistId !== expected.therapistId ||
        scope.professionalUid !== expected.professionalUid) {
      return "authorization_changed";
    }
  } catch (error) {
    if (!(error instanceof HttpsError) ||
        error.code !== "permission-denied") throw error;
    return "authorization_changed";
  }
  return null;
}

function attemptEmailCapture({
  tx, ref, notice, job, mode, simulateFailure, key = "urgent",
}) {
  const attempts = job.attempts + 1;
  const updatedAt = Timestamp.now();
  if (simulateFailure) {
    const status = attempts >= MAX_EMAIL_ATTEMPTS ? "failed" : "retryable";
    return {status, attempts, updatedAt};
  }
  const reminder = key !== "urgent";
  tx.create(emailRecord(ref, "email_captures", key), {
    subject: notice.closureReminder23 ? "Tienes un recordatorio" :
      (reminder ? "Tienes un aviso urgente pendiente de revisión" :
        "Tienes un aviso urgente"),
    body: "Inicia sesión y abre Notificaciones para consultar tu aviso.",
    occurredAt: notice.createdAt,
    reference: job.reference,
    link: new URL(SESSION_PATH[mode], QA_WEB_ORIGIN).href,
  });
  return {status: "captured", attempts, updatedAt};
}

function validReminderPolicy(policy) {
  return policy &&
    Object.keys(policy).length === 4 &&
    isDocId(policy.version) &&
    Number.isInteger(policy.firstMinutes) &&
    policy.firstMinutes >= 5 && policy.firstMinutes <= 60 &&
    Number.isInteger(policy.secondMinutes) &&
    policy.secondMinutes >= 30 && policy.secondMinutes <= 240 &&
    policy.secondMinutes > policy.firstMinutes &&
    Number.isInteger(policy.repeatMinutes) &&
    policy.repeatMinutes >= 60 && policy.repeatMinutes <= 1440;
}

async function readReminderPolicy(tx, db) {
  const ref = db.doc("runtime_controls/notification_center_30_reminders");
  const pointer = await tx.get(ref);
  if (!pointer.exists) return DEFAULT_REMINDER_POLICY;
  const version = pointer.get("version");
  if (isDocId(version) && version !== DEFAULT_REMINDER_POLICY.version) {
    const policy = (await tx.get(ref.collection("versions").doc(version)))
        .data();
    if (policy?.version === version && validReminderPolicy(policy)) {
      return policy;
    }
  }
  throw new HttpsError("failed-precondition", "Cadencia QA inválida.");
}

async function readAdminReminderPolicy(tx, db) {
  const ref = db.doc("notification_center_30_admin_qa/current");
  const versions = ref.collection("versions");
  const pointer = await tx.get(ref);
  if (!pointer.exists && (await tx.get(versions.limit(1))).empty) {
    return DEFAULT_REMINDER_POLICY;
  }
  const version = pointer.get("version");
  if (Number.isSafeInteger(version) && version > 0 &&
      Object.keys(pointer.data()).length === 1) {
    const doc = await tx.get(versions.doc(String(version)));
    const row = doc.data();
    if (row && Object.keys(row).length === 7 && row.version === version &&
        row.previousVersion === (version === 1 ? null : version - 1) &&
        Number.isSafeInteger(row.createdAt) && row.createdAt >= 0 &&
        row.createdAt <= MAX_TIMESTAMP_MS && typeof row.actorUid === "string" &&
        row.actorUid.length > 0 && row.actorUid.length <= 128 &&
        Number.isInteger(row.first) && row.first >= 15 && row.first <= 1425 &&
        Number.isInteger(row.second) &&
        row.second >= 60 && row.second <= 1440 &&
        row.second - row.first >= 15 &&
        Number.isInteger(row.repeat) &&
        row.repeat >= 240 && row.repeat <= 1440 &&
        (version !== 1 ||
          (row.first === 15 && row.second === 60 && row.repeat === 240))) {
      return {
        version: `admin-v${version}`, firstMinutes: row.first,
        secondMinutes: row.second, repeatMinutes: row.repeat,
      };
    }
  }
  throw new HttpsError("failed-precondition", "Cadencia Admin QA inválida.");
}

// Called only by internal QA. The clock controls due dates, not audit stamps.
async function tickUrgentReminder30QA(app, {recipientUid, mode, id},
    {clock = Date.now, simulateFailure = false, expectedDueAtMs} = {}) {
  const db = inbox(app);
  if (!urgentEmailEnabled() || !remindersEnabled()) {
    throw new HttpsError("failed-precondition", "Recordatorios QA inactivos.");
  }
  validateScope(recipientUid, mode);
  if (mode !== "psychologist") throw denied();
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) {
    throw new HttpsError("invalid-argument", "Identificador inválido.");
  }
  const nowMs = scheduleTime(clock);
  const ref = items(db, recipientUid, mode).doc(id);
  const stateRef = ref.collection("reminder_state").doc("urgent");
  return db.runTransaction(async (tx) => {
    const [noticeDoc, original, stateDoc] = await tx.getAll(
        ref, emailRecord(ref, "email_outbox"), stateRef,
    );
    const work = await readSchedule(tx, db, ref, "reminder");
    if (staleSchedule(work, expectedDueAtMs, nowMs)) return {status: "stale"};
    const notice = noticeDoc.data();
    const expected = original.get("scope");
    const existing = stateDoc.data();
    if (notice?.crisisReminder === true && !crisisRemindersEnabled()) {
      return {status: "disabled"};
    }
    if (!expected || !notice?.reviewScope ||
        (notice.crisisAlert === true && notice.crisisReminder !== true) ||
        existing?.status === "stopped") {
      advanceSchedule(tx, work);
      const status = existing?.status === "stopped" ? "stopped" : "not_queued";
      return {status};
    }
    const suppression = await emailSuppression(
        tx, db, notice, expected, recipientUid, mode,
    );
    if (suppression) {
      const stop = {status: "stopped", suppression, updatedAt: Timestamp.now()};
      const pending = existing &&
        emailRecord(ref, "email_outbox", existing.key);
      const pendingRetry = pending &&
        (await tx.get(pending)).get("status") === "retryable";
      if (pendingRetry) tx.update(pending, {...stop, status: "suppressed"});
      tx.set(stateRef, stop, {merge: true});
      advanceSchedule(tx, work);
      projectOperations(tx, db, notice, {
        reminderState: "stopped", reminderStopReason: suppression,
        nextReminderAtMs: null,
        ...(pendingRetry ? {lastReminderState: "suppressed"} : {}),
      }, stop.updatedAt);
      return {status: "stopped"};
    }
    const policy = existing?.policy ?? notice.reminderPolicy ??
      (adminCadenceEnabled() ? DEFAULT_REMINDER_POLICY :
        await readReminderPolicy(tx, db));
    const alertAtMs = notice.createdAt.toMillis();
    const state = existing ?? {
      policy, status: "active", sequence: 1, key: "reminder-1",
      dueAtMs: alertAtMs + policy.firstMinutes * MINUTE_MS,
    };
    const initialStatus = original.get("status");
    const initialEvaluated = original.get("scheduleEvaluatedAtMs") ?? 0;
    const initialPending = ["pending", "retryable"].includes(initialStatus);
    const initialWork = work?.exists && initialPending ?
      await tx.get(scheduleRef(db, ref, "email")) : null;
    const initialHasDue = Number.isSafeInteger(initialWork?.get("dueAtMs"));
    const nextDueAtMs = Math.max(state.dueAtMs, state.retryAtMs ?? 0,
        deadline(work) ?? 0,
        work?.exists ? initialEvaluated + MINUTE_MS : 0,
        initialHasDue ? nowMs + MINUTE_MS : 0);
    if (nowMs < nextDueAtMs) {
      if (deadline(work) !== nextDueAtMs) {
        advanceSchedule(tx, work, nextDueAtMs);
      }
      if (!existing) {
        const updatedAt = Timestamp.now();
        tx.create(stateRef, {...state, updatedAt});
        projectOperations(tx, db, notice, {
          reminderState: "active", nextReminderAtMs: nextDueAtMs,
        }, updatedAt);
      } else if (deadline(work) !== nextDueAtMs && work?.exists) {
        projectOperations(tx, db, notice, {
          nextReminderAtMs: nextDueAtMs,
        }, Timestamp.now());
      }
      return {status: "not_due"};
    }

    const jobRef = emailRecord(ref, "email_outbox", state.key);
    const job = (await tx.get(jobRef)).data() ?? {
      reference: randomUUID(), attempts: 0,
    };
    const outcome = attemptEmailCapture({
      tx, ref, notice, job, mode, simulateFailure, key: state.key,
    });
    tx.set(jobRef, {
      ...job, ...outcome, policyVersion: policy.version,
      scheduledForMs: state.dueAtMs, evaluatedAtMs: nowMs,
    });
    const retrying = outcome.status === "retryable";
    const gap = state.sequence === 1 ?
      policy.secondMinutes - policy.firstMinutes : policy.repeatMinutes;
    const sequence = state.sequence + 1;
    const nextReminderAtMs = nowMs + (retrying ? 1 : gap) * MINUTE_MS;
    const next = retrying ? {...state, retryAtMs: nextReminderAtMs} : {
      policy, status: "active", sequence, key: `reminder-${sequence}`,
      dueAtMs: nextReminderAtMs,
    };
    tx.set(stateRef, {...next, updatedAt: outcome.updatedAt});
    advanceSchedule(tx, work, nextReminderAtMs);
    projectOperations(tx, db, notice, {
      reminderState: "active",
      lastReminderState: outcome.status, nextReminderAtMs,
      ...(outcome.status === "captured" ? {
        remindersCaptured: FieldValue.increment(1),
        lastReminderCapturedAt: outcome.updatedAt,
      } : {}),
    }, outcome.updatedAt);
    return {status: outcome.status};
  });
}

async function tickClosureReminder23(db, work, nowMs, simulateFailure) {
  return db.runTransaction(async (tx) => {
    const latest = await tx.get(work.ref);
    if (staleSchedule(latest, deadline(work), nowMs)) return {status: "stale"};
    const {appointmentId, closedAtMs, step, kind} = latest.data();
    if (kind !== "closure23" || typeof appointmentId !== "string" ||
        !/^[A-Za-z0-9_-]{1,160}$/.test(appointmentId) ||
        closureReminderRef(db, appointmentId).path !== work.ref.path ||
        !Number.isSafeInteger(closedAtMs) || closedAtMs < 0 ||
        !Number.isInteger(step) || CLOSURE_MILESTONES_MS[step] === undefined) {
      throw new Error("Invalid QA closure schedule entry.");
    }
    const target = await pendingClosureReminder23(
        tx, db, appointmentId, closedAtMs, nowMs,
    );
    if (!target) {
      advanceSchedule(tx, latest);
      return {status: "suppressed"};
    }
    // An overdue tick sends only the latest applicable milestone.
    const dueStep = CLOSURE_MILESTONES_MS.findLastIndex(
        (offset) => closedAtMs + offset <= nowMs,
    );
    if (dueStep < step) return {status: "not_due"};
    if (simulateFailure) throw new Error("QA capture unavailable.");
    let prepare;
    try {
      prepare = await prepareNotification(tx, db, {
        ...target, mode: "patient", priority: "important",
        eventId: `closure23-${appointmentId}-${dueStep}`,
      }, nowMs, undefined, true);
    } catch (error) {
      if (!(error instanceof HttpsError) ||
          error.code !== "permission-denied") throw error;
      advanceSchedule(tx, latest);
      return {status: "suppressed"};
    }
    const {created} = prepare();
    const nextStep = dueStep + 1;
    const next = CLOSURE_MILESTONES_MS[nextStep];
    if (next === undefined) advanceSchedule(tx, latest);
    else {
      tx.update(latest.ref, {step: nextStep,
        closureDueAtMs: closedAtMs + next, infrastructureErrors: 0});
    }
    return {status: created ? "captured" : "stale"};
  });
}

async function manageDiaryReminder28(request) {
  const db = inbox(getApp());
  if (!localDiaryReminders28Enabled()) throw denied();
  const {uid, mode, data} = requestScope(
      request, "therapyId", "action", "days", "time",
  );
  const {therapyId, action} = data;
  if (mode !== "patient") throw denied();
  if (!isDocId(therapyId) || !["status", "save", "disable"].includes(action)) {
    throw new HttpsError("invalid-argument", "Revisa el recordatorio.");
  }
  const plan = action === "save" ? diarySchedule(data) : null;
  const nowMs = Date.now();
  const ref = diaryReminderRef(db, uid, therapyId);
  return db.runTransaction(async (tx) => {
    await requireInboxRole(tx, db, uid, mode);
    if (!await canScheduleDiary(tx, db, uid, therapyId)) throw denied();
    const previous = (await tx.get(ref)).data();
    if (action === "disable") {
      if (previous) tx.delete(ref);
      return {enabled: false};
    }
    if (plan) {
      const sameSchedule = previous && !previous.quarantined &&
        previous.time === plan.time &&
        JSON.stringify(previous.days) === JSON.stringify(plan.days);
      if (!sameSchedule) {
        const occurrence = nextDiaryOccurrence(nowMs, plan);
        tx.set(ref, {kind: "diary28", recipientUid: uid, therapyId, ...plan,
          diaryDueAtMs: occurrence, occurrenceAtMs: occurrence,
          infrastructureErrors: 0});
      }
      return {enabled: true, ...plan};
    }
    return previous && !previous.quarantined ?
      {enabled: true, days: previous.days, time: previous.time} :
      {enabled: false};
  });
}

async function tickDiaryReminder28(db, work, nowMs, simulateFailure) {
  return db.runTransaction(async (tx) => {
    const latest = await tx.get(work.ref);
    if (staleSchedule(latest, deadline(work), nowMs)) return "stale";
    const {recipientUid, therapyId, occurrenceAtMs} = latest.data();
    validateScope(recipientUid, "patient");
    if (!isDocId(therapyId) || !Number.isSafeInteger(occurrenceAtMs) ||
        diaryReminderRef(db, recipientUid, therapyId).path !== work.ref.path) {
      throw new Error("Invalid QA diary reminder.");
    }
    try {
      await requireInboxRole(tx, db, recipientUid, "patient");
      if (!await canScheduleDiary(tx, db, recipientUid, therapyId)) {
        throw denied();
      }
    } catch (error) {
      if (error.code !== "permission-denied") throw error;
      advanceSchedule(tx, latest);
      return "suppressed";
    }
    const plan = diarySchedule(latest.data());
    const next = nextDiaryOccurrence(nowMs, plan);
    let status = "skipped";
    // A missed local minute is skipped, including retries after that minute.
    if (nowMs >= occurrenceAtMs && nowMs - occurrenceAtMs < MINUTE_MS) {
      if (simulateFailure) throw new Error("QA capture unavailable.");
      const day = agendaDate(new Date(occurrenceAtMs));
      const prepare = await prepareNotification(tx, db, {
        eventId: `${latest.id}-${day}`, recipientUid, mode: "patient",
        priority: "general", diaryReminder28: true,
      }, nowMs);
      status = prepare().created ? "captured" : "stale";
    }
    tx.update(latest.ref, {diaryDueAtMs: next, occurrenceAtMs: next,
      infrastructureErrors: 0});
    return status;
  });
}

async function postponeScheduleError(db, snapshot, nowMs) {
  return db.runTransaction(async (tx) => {
    const latest = await tx.get(snapshot.ref);
    if (deadline(latest) !== deadline(snapshot)) return;
    const previous = latest.get("infrastructureErrors");
    const count = Number.isSafeInteger(previous) && previous >= 0 ?
      previous : 0;
    const infrastructureErrors = count + 1;
    const quarantined = infrastructureErrors >= MAX_SCHEDULE_ERRORS;
    tx.update(snapshot.ref, {
      infrastructureErrors, quarantined,
      [deadlineField(latest)]: quarantined ? null :
        nowMs + (latest.get("kind") === "diary28" ? 1000 : MINUTE_MS),
    });
  });
}

// One bounded page per local tick. Cursor progression is durable in dueAtMs.
async function runNotificationSchedule30QA(app,
    {clock = Date.now, limit = 10, simulateFailure = false} = {}) {
  const db = inbox(app);
  const email = urgentEmailEnabled();
  const closureReminders = email && closureReminders23Enabled();
  const diaryReminders = localDiaryReminders28Enabled();
  const urgentReminders = email && remindersEnabled();
  if (!scheduleEnabled() || (!urgentReminders && !closureReminders &&
      !diaryReminders)) {
    throw new HttpsError("failed-precondition", "Ejecución QA inactiva.");
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_SIZE) {
    throw new TypeError("Invalid QA page size.");
  }
  const nowMs = scheduleTime(clock);
  const due = (field) => db.collection(SCHEDULE_COLLECTION)
      .where(field, ">=", 0).where(field, "<=", nowMs)
      .orderBy(field).limit(limit + 1).get();
  const pages = await Promise.all([
    ...(urgentReminders ? [due("dueAtMs")] : []),
    ...(closureReminders ? [due("closureDueAtMs")] : []),
    ...(email && crisisRemindersEnabled() ? [due("crisisDueAtMs")] : []),
    ...(diaryReminders ? [due("diaryDueAtMs")] : []),
  ]);
  const pending = pages.flatMap((page) => page.docs)
      .sort((left, right) => deadline(left) - deadline(right));
  const outcomes = {};
  for (const work of pending.slice(0, limit)) {
    const {kind, id, recipientUid, mode} = work.data();
    const dueAtMs = deadline(work);
    let status;
    try {
      if (kind === "diary28") {
        status = await tickDiaryReminder28(db, work, nowMs, simulateFailure);
      } else if (kind === "closure23") {
        status = (await tickClosureReminder23(db, work, nowMs, simulateFailure))
            .status;
      } else {
        validateScope(recipientUid, mode);
        if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) ||
            !["email", "reminder"].includes(kind) ||
            scheduleRef(db, items(db, recipientUid, mode).doc(id), kind).id !==
              work.id) {
          throw new Error("Invalid QA schedule entry.");
        }
        const handler = kind === "email" ?
          captureUrgentEmail30QA : tickUrgentReminder30QA;
        const result = await handler(app, {id, recipientUid, mode}, {
          clock: () => nowMs, expectedDueAtMs: dueAtMs, simulateFailure,
        });
        status = result.status;
      }
    } catch {
      await postponeScheduleError(db, work, nowMs);
      status = "infrastructure_error";
    }
    outcomes[status] = (outcomes[status] ?? 0) + 1;
  }
  return {hasMore: pending.length > limit, outcomes};
}

function requestScope(request, ...extraKeys) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const data = request.data || {};
  if (Object.keys(data).some((key) => !["mode", ...extraKeys].includes(key))) {
    throw new HttpsError("invalid-argument", "Solicitud inválida.");
  }
  const {uid} = request.auth;
  validateScope(uid, data.mode);
  return {uid, mode: data.mode, data};
}

async function listNotificationCenter30(request) {
  const {uid, mode, data} = requestScope(request, "cursor", "priority");
  const {cursor, priority} = data;
  if (priority !== undefined &&
      (typeof priority !== "string" || !Object.hasOwn(TEMPLATES, priority))) {
    throw new HttpsError("invalid-argument", "Prioridad inválida.");
  }
  if (cursor !== undefined &&
      (typeof cursor !== "string" ||
      !/^[0-2]-\d{16}-[a-f0-9]{64}$/.test(cursor))) {
    throw new HttpsError("invalid-argument", "Página inválida.");
  }
  const db = inbox(getApp());
  const collection = items(db, uid, mode);
  const rank = priority === undefined ? null : TEMPLATES[priority].rank;
  if (rank !== null && cursor && !cursor.startsWith(`${rank}-`)) {
    throw new HttpsError("invalid-argument", "Página inválida.");
  }
  const sorted = (rank === null ? collection :
    collection.where("orderKey", ">=", `${rank}-`)
        .where("orderKey", "<", `${rank + 1}-`)).orderBy("orderKey");
  const query = cursor ? sorted.startAfter(cursor) : sorted;
  return db.runTransaction(async (tx) => {
    await requireInboxRole(tx, db, uid, mode);
    const page = await tx.get(query.limit(PAGE_SIZE + 1));
    const count = await tx.get(collection.where("readAt", "==", null).count());
    const docs = page.docs.slice(0, PAGE_SIZE);
    const checks = new Map();
    const allowed = (doc) => {
      if (doc.get("caseEvent") === true) {
        const scope = doc.get("case34");
        const key = JSON.stringify(["case34", scope?.caseId, scope?.kind]);
        if (!checks.has(key)) {
          checks.set(key, caseNoticeCode(tx, db, uid, mode, doc.data()));
        }
        return checks.get(key);
      }
      if (doc.get("crisisAlert") !== true) return true;
      const key = JSON.stringify([
        doc.get("reviewScope"), doc.get("alertRevision"),
      ]);
      if (!checks.has(key)) {
        checks.set(key, canAccessCrisisNotice28(tx, db, uid, doc.data()));
      }
      return checks.get(key);
    };
    const visible = await Promise.all(docs.map(allowed));
    const unreadAlerts = mode === "psychologist" ? await tx.get(
        collection.where("crisisAlert", "==", true).where("readAt", "==", null),
    ) : null;
    const unreadCases = await tx.get(
        collection.where("caseEvent", "==", true).where("readAt", "==", null),
    );
    const unread = await Promise.all(
        [...unreadCases.docs, ...(unreadAlerts?.docs ?? [])].map(allowed),
    );
    return {
      items: docs.flatMap((doc, i) =>
        visible[i] ? [present(doc, mode, visible[i])] : []),
      unreadCount: count.data().count - unread.filter((value) => !value).length,
      nextCursor: page.size > PAGE_SIZE ? docs.at(-1).get("orderKey") : null,
    };
  }, {readOnly: true});
}

function noticeScope(request) {
  const {uid, mode, data} = requestScope(request, "id");
  if (typeof data.id !== "string" || !/^[a-f0-9]{64}$/.test(data.id)) {
    throw new HttpsError("invalid-argument", "Identificador inválido.");
  }
  return {uid, mode, id: data.id};
}

async function markNotificationCenter30Read(request) {
  const {uid, mode, id} = noticeScope(request);
  const db = inbox(getApp());
  const ref = items(db, uid, mode).doc(id);
  return db.runTransaction(async (tx) => {
    await requireInboxRole(tx, db, uid, mode);
    const doc = await tx.get(ref);
    if (!doc.exists ||
        !await canAccessCrisisNotice28(tx, db, uid, doc.data()) ||
        (doc.get("caseEvent") === true &&
          !await caseNoticeCode(tx, db, uid, mode, doc.data()))) throw denied();
    const prior = doc.get("readAt");
    if (prior) return {readAtMs: prior.toMillis()};
    const readAt = Timestamp.now();
    tx.update(ref, {readAt});
    projectOperations(tx, db, doc.data(), {readAt}, readAt);
    return {readAtMs: readAt.toMillis()};
  });
}

async function confirmNotificationCenter30Review(request) {
  const {uid, mode, id} = noticeScope(request);
  if (mode !== "psychologist") throw denied();
  const db = inbox(getApp());
  const ref = items(db, uid, mode).doc(id);
  return db.runTransaction(async (tx) => {
    await requireInboxRole(tx, db, uid, mode);
    const notice = (await tx.get(ref)).data();
    const scope = notice?.reviewScope;
    if (notice?.priority !== "urgent" || !isDocId(scope?.therapyId) ||
        !await canAccessCrisisNotice28(tx, db, uid, notice)) {
      throw denied();
    }
    const current = await reviewAssignment(tx, db, uid, scope.therapyId);
    if (scope.therapistId !== current.therapistId) throw denied();
    if (notice.reviewedAt) return {reviewedAtMs: notice.reviewedAt.toMillis()};
    const hasReminders = (notice.crisisAlert !== true ||
      notice.crisisReminder === true) && operationsRef(db, notice) &&
      (await tx.get(emailRecord(ref, "email_outbox"))).exists;
    const reviewedAt = Timestamp.now();
    tx.update(ref, {
      reviewedAt,
      reviewedBy: {uid, mode, therapistId: current.therapistId},
    });
    projectOperations(tx, db, notice, {
      reviewState: "reviewed", reviewedAt,
      ...(hasReminders ? {
        reminderState: "stopped", reminderStopReason: "already_reviewed",
        nextReminderAtMs: null,
      } : {}),
    }, reviewedAt);
    return {reviewedAtMs: reviewedAt.toMillis()};
  });
}

module.exports = {
  localInbox30Enabled, enqueueNotification30QA, captureUrgentEmail30QA,
  listNotificationCenter30, markNotificationCenter30Read,
  confirmNotificationCenter30Review, tickUrgentReminder30QA,
  runNotificationSchedule30QA, prepareCrisisNotification28QA,
  localDiaryReminders28Enabled, manageDiaryReminder28,
};
