const {getApp} = require("firebase-admin/app");
const {getFirestore, FieldValue} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {localPrivacyEnabled, blockRef} = require("../accounts/privacy17Gate");
const {requireVerifiedEmail, requirePatientRole} =
  require("../accounts/accessPolicy");
const {rolesOf} = require("../accounts/rolesOf");
const {diaryCollection, manualDiaryEnabled} = require("./manualDiary");
const {draftRef, archiveDraft} = require("./aiDraftStorage28");
const projectId = "demo-lurems-followup";
const policyVersion = 1;

function localAiContext28Enabled(env = process.env) {
  return env.ENABLE_AI_CONTEXT_28_QA === "true" &&
    env.ENABLE_DIARY_28_QA === "true" && env.GCLOUD_PROJECT === projectId &&
    env.FIRESTORE_EMULATOR_HOST === "127.0.0.1:8080" &&
    env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099" &&
    localPrivacyEnabled(env);
}

function denied() {
  return new HttpsError("permission-denied", "Contexto IA no disponible.");
}

function badInput() {
  return new HttpsError("invalid-argument", "Revisa la acción solicitada.");
}

function resourceId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value) &&
    !/^__.*__$/.test(value);
}

function qaDb(app) {
  if (!localAiContext28Enabled() || app.options.projectId !== projectId) {
    throw new HttpsError(
        "failed-precondition", "Contexto IA solo en QA local.",
    );
  }
  return getFirestore(app);
}

function timeVersion(time) {
  return time ? `${time.seconds}.${time.nanoseconds}` : "";
}

function stamp(snapshot) {
  return timeVersion(snapshot.updateTime);
}

async function therapyAccess(db, tx, request, therapyId, role) {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Inicia sesión.");
  }
  requireVerifiedEmail(request.auth);
  if (!resourceId(therapyId)) throw badInput();
  if (!await manualDiaryEnabled(db, tx)) {
    throw new HttpsError("failed-precondition", "Privacidad QA inactiva.");
  }
  return storedTherapyAccess(db, tx, therapyId, request.auth.uid, role);
}

async function storedTherapyAccess(db, tx, therapyId, uid, role) {
  const [therapyDoc] = await tx.getAll(db.doc(`terapias/${therapyId}`), {
    fieldMask: ["estado", "pacienteUid", "terapeutaId", "initialAppointmentId"],
  });
  const {estado, pacienteUid, terapeutaId, initialAppointmentId} =
    therapyDoc.data() || {};
  if (estado !== "activo" || !resourceId(pacienteUid) ||
      !resourceId(terapeutaId) ||
      (role === "patient" && uid !== pacienteUid)) throw denied();
  const [patient, therapist, patientPrivacy, professionalPrivacy, block] =
    await tx.getAll(
        db.doc(`users/${pacienteUid}`), db.doc(`therapists/${terapeutaId}`),
        db.doc(`privacy_17_patients/${pacienteUid}`),
        db.doc(`privacy_17_professionals/${terapeutaId}`),
        blockRef(db, pacienteUid, terapeutaId),
    );
  const professionalUid = therapist.get("uid");
  if (!resourceId(professionalUid) || therapist.get("activo") === false ||
      (role === "psychologist" && uid !== professionalUid) ||
      block.get("blocked") === true || !patient.exists ||
      (patientPrivacy.exists && patientPrivacy.get("status") !== "active") ||
      (professionalPrivacy.exists &&
        !["active", "closing"].includes(professionalPrivacy.get("status")))) {
    throw denied();
  }
  requirePatientRole(patient.data());
  const [professional, professionalPatientPrivacy] = await tx.getAll(
      db.doc(`users/${professionalUid}`),
      db.doc(`privacy_17_patients/${professionalUid}`),
  );
  const professionalUser = professional.data();
  if (!rolesOf(professionalUser).includes("psychologist") ||
      [patient.data(), professionalUser].some((user) =>
        user.accountStatus && user.accountStatus !== "active") ||
      (professionalPatientPrivacy.get("status") === "deletion_requested" &&
        professionalPatientPrivacy.get("receipt.scope") === "whole_account")) {
    throw denied();
  }
  const link = [pacienteUid, terapeutaId, professionalUid,
    stamp(patientPrivacy), stamp(professionalPrivacy), stamp(block)];
  const accessVersion = [stamp(therapyDoc), stamp(therapist),
    timeVersion(patient.get("accountStatusUpdatedAt")),
    timeVersion(professional.get("accountStatusUpdatedAt"))].join(":");
  return {therapyId, pacienteUid, terapeutaId, professionalUid,
    initialAppointmentId, link: link.join(":"), accessVersion};
}

function consentRef(db, therapyId) {
  return db.doc(`therapy_ai_context_consents_qa/${therapyId}`);
}

function orientationRef(db, ctx) {
  return db.collection("therapy_ai_orientations_qa").doc(ctx.therapyId)
      .collection("professionals").doc(ctx.terapeutaId)
      .collection("authors").doc(ctx.professionalUid);
}

function allowedConsent(data, ctx) {
  return data?.enabled === true && data.link === ctx.link &&
    data.policyVersion === policyVersion &&
    Number.isSafeInteger(data.revision) && data.revision > 0;
}

function verifyFields(data, allowed) {
  if (!data || Object.keys(data).some((key) => !allowed.includes(key))) {
    throw badInput();
  }
}

async function manageAiContextConsent28(request, app = getApp()) {
  const data = request.data;
  verifyFields(data, ["therapyId", "action", "revision", "confirm"]);
  if (!["status", "grant", "revoke"].includes(data.action)) throw badInput();
  const db = qaDb(app);
  return db.runTransaction(async (tx) => {
    const ctx = await therapyAccess(db, tx, request, data.therapyId, "patient");
    const ref = consentRef(db, ctx.therapyId);
    const prior = (await tx.get(ref)).data();
    const revision = prior?.revision ?? 0;
    const enabled = allowedConsent(prior, ctx);
    if (data.action === "status") return {enabled, revision};
    if (!Number.isSafeInteger(data.revision) ||
        (data.action === "grant" && data.confirm !== true)) throw badInput();
    if (data.revision !== revision) {
      throw new HttpsError("aborted", "El permiso cambió. Vuelve a cargar.");
    }
    const grant = data.action === "grant";
    if (grant === enabled && (grant || prior?.enabled !== true)) {
      return {enabled, revision};
    }
    const draft = await tx.get(draftRef(db, ctx.therapyId));
    const next = {
      enabled: grant, revision: revision + 1, policyVersion,
      link: ctx.link, actorUid: request.auth.uid,
      updatedAt: FieldValue.serverTimestamp(),
    };
    tx.set(ref, next);
    tx.create(ref.collection("revisions").doc(String(next.revision)), next);
    archiveDraft(tx, draft, "consent_changed", next.updatedAt);
    return {enabled: next.enabled, revision: next.revision};
  });
}

async function manageAiOrientation28(request, app = getApp()) {
  const data = request.data;
  verifyFields(data, ["therapyId", "action", "text", "revision"]);
  if (!["status", "save"].includes(data.action)) throw badInput();
  const db = qaDb(app);
  return db.runTransaction(async (tx) => {
    const ctx = await therapyAccess(
        db, tx, request, data.therapyId, "psychologist",
    );
    const ref = orientationRef(db, ctx);
    const prior = (await tx.get(ref)).data();
    const revision = prior?.revision ?? 0;
    const owns = prior?.authorUid === ctx.professionalUid &&
      prior?.therapistId === ctx.terapeutaId && prior?.patientUid ===
      ctx.pacienteUid;
    if (data.action === "status") {
      return {text: owns ? prior.text : "", revision,
        updatedAtMs: owns ? prior.updatedAt?.toMillis() ?? null : null};
    }
    if (typeof data.text !== "string" || data.text.length > 600 ||
        !Number.isSafeInteger(data.revision)) throw badInput();
    if (data.revision !== revision) {
      throw new HttpsError("aborted", "La orientación cambió. Recárgala.");
    }
    tx.set(ref, {
      text: data.text.trim(), revision: revision + 1,
      authorUid: ctx.professionalUid, therapistId: ctx.terapeutaId,
      patientUid: ctx.pacienteUid, updatedAt: FieldValue.serverTimestamp(),
    });
    return {revision: revision + 1};
  });
}

async function allowedContext(db, tx, request, therapyId) {
  const ctx = await therapyAccess(db, tx, request, therapyId, "patient");
  const consent = (await tx.get(consentRef(db, therapyId))).data();
  if (!allowedConsent(consent, ctx)) throw denied();
  return {ctx, revision: consent.revision};
}

// Retention checks stored authority without authenticating as the owner.
async function currentDraftAuthority28QA(db, tx, therapyId, row) {
  if (!resourceId(therapyId)) return false;
  try {
    const ctx = await storedTherapyAccess(
        db, tx, therapyId, row.ownerUid, "patient",
    );
    const consent = (await tx.get(consentRef(db, therapyId))).data();
    return ctx.accessVersion === row.accessVersion &&
      allowedConsent(consent, ctx) && consent.revision === row.consentRevision;
  } catch (error) {
    if (error instanceof HttpsError && error.code === "permission-denied") {
      return false;
    }
    throw error;
  }
}

// Internal QA authority only. A prepared request carries no clinical content.
async function prepareAiContext28QA(app, request, therapyId) {
  const db = qaDb(app);
  return db.runTransaction(async (tx) => {
    const {ctx, revision} = await allowedContext(db, tx, request, therapyId);
    return {uid: request.auth.uid, therapyId, revision,
      accessVersion: ctx.accessVersion};
  });
}

function summaryText(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function dates(value) {
  const ms = typeof value?.toMillis === "function" ? value.toMillis() :
    typeof value === "string" ? Date.parse(value) : 0;
  return Number.isFinite(ms) ? ms : 0;
}

function withinTherapy(row, ctx) {
  return row?.terapiaId === ctx.therapyId &&
    row.pacienteUid === ctx.pacienteUid && row.terapeutaId === ctx.terapeutaId;
}

function currentEntry(row, ctx) {
  return withinTherapy(row, ctx) &&
    (row.archived === undefined || row.archived === false) &&
    row.status !== "archived" && !row.archivedAt;
}

function buildEntry(row) {
  const source = Array.isArray(row.emotions) ? row.emotions :
    [{mood: row.mood, intensity: row.intensity}];
  const emotions = source.slice(0, 6).map((item) => ({
    mood: summaryText(item?.mood, 60), intensity: item?.intensity,
  })).filter(({mood, intensity}) => mood && Number.isInteger(intensity) &&
    intensity >= 1 && intensity <= 10);
  return {emotions, note: summaryText(row.note, 360)};
}

async function sourceSnapshots(db, tx, ctx, metadataOnly) {
  const diary = (collection) => db.collection(collection)
      .where("terapiaId", "==", ctx.therapyId).orderBy("createdAt", "desc")
      .select(...(metadataOnly ? [] :
        ["terapiaId", "pacienteUid", "terapeutaId", "createdAt",
          "archived", "archivedAt", "status", "emotions", "mood",
          "intensity", "note"])).limit(24);
  const goals = db.collection("therapy_goals")
      .where("terapiaId", "==", ctx.therapyId).where("status", "==", "active")
      .select(...(metadataOnly ? [] :
        ["terapiaId", "pacienteUid", "terapeutaId", "title", "description"]))
      .limit(12);
  const appointment = resourceId(ctx.initialAppointmentId) ?
    tx.getAll(db.doc(`citas/${ctx.initialAppointmentId}`), {
      fieldMask: metadataOnly ? ["terapiaId"] :
        ["terapiaId", "pacienteUid", "terapeutaId", "estado", "paymentStatus",
          "surveySummarySnapshot.motivoConsulta",
          "surveySummarySnapshot.temas"],
    }) : [];
  const ref = orientationRef(db, ctx);
  const orientation = metadataOnly ?
    tx.getAll(ref, {fieldMask: ["revision"]}).then(([doc]) => doc) :
    tx.get(ref);
  return Promise.all([
    tx.get(diary(diaryCollection)), tx.get(diary("emotional_checkins")),
    tx.get(goals), orientation, appointment,
  ]);
}

function sourceStamps([manual, legacy, goalRows, orientation, initial]) {
  return [
    ...manual.docs, ...legacy.docs, ...goalRows.docs, orientation, ...initial,
  ].map(stamp);
}

async function assemble(db, tx, ctx) {
  const sources = await sourceSnapshots(db, tx, ctx, false);
  const [manual, legacy, goalRows, orientation, initial] = sources;
  const record = initial[0]?.data();
  const source = withinTherapy(record, ctx) && record.estado !== "cancelada" &&
    record.paymentStatus === "confirmed" ? record.surveySummarySnapshot : null;
  const instructions = orientation.data();
  const sourceVersion = sourceStamps(sources);
  const context = {
    diary: [...manual.docs, ...legacy.docs].map((doc) => doc.data())
        .filter((row) => currentEntry(row, ctx))
        .sort((a, b) => dates(b.createdAt) - dates(a.createdAt)).slice(0, 8)
        .map(buildEntry).filter((row) => row.note || row.emotions.length),
    survey: source ? {
      reason: summaryText(source.motivoConsulta, 360),
      topics: Array.isArray(source.temas) ? source.temas.slice(0, 6)
          .map((topic) => summaryText(topic, 60)).filter(Boolean) : [],
    } : null,
    goals: goalRows.docs.map((doc) => doc.data())
        .filter((row) => withinTherapy(row, ctx)).slice(0, 3).map((row) => ({
          title: summaryText(row.title, 120),
          description: summaryText(row.description, 240),
        })).filter((row) => row.title),
    orientation: instructions?.authorUid === ctx.professionalUid &&
      instructions.therapistId === ctx.terapeutaId &&
      instructions.patientUid === ctx.pacienteUid ?
      summaryText(instructions.text, 600) : "",
  };
  return {context, sourceVersion};
}

// Internal transaction gate. Callers can read or write only in this
// transaction. Avoid external effects because Firestore can retry it.
async function withAiContextAuthority28QA(app, request, therapyId, work,
    ticket) {
  const db = qaDb(app);
  if (ticket && ticket.uid !== request.auth?.uid) throw denied();
  return db.runTransaction(async (tx) => {
    const {ctx, revision} = await allowedContext(db, tx, request, therapyId);
    if (ticket && (ticket.revision !== revision ||
        ticket.accessVersion !== ctx.accessVersion)) throw denied();
    return work({db, tx, ctx, revision});
  });
}

async function projectAiContextForUse28QA(app, request, ticket, transform,
    {beforeContext, afterContext} = {}) {
  if (!ticket) throw denied();
  return withAiContextAuthority28QA(
      app, request, ticket.therapyId, async (access) => {
        if (beforeContext) await beforeContext(access);
        const {context, sourceVersion} =
          await assemble(access.db, access.tx, access.ctx);
        const result = transform(context, sourceVersion);
        return afterContext ? afterContext(access, result) : result;
      }, ticket,
  );
}

function readAiContextForUse28QA(app, request, ticket) {
  return projectAiContextForUse28QA(app, request, ticket, (context) => context);
}

// Sharing checks source freshness without reading the source text.
async function withAiRecordAuthority28QA(app, request, therapyId, role, work) {
  const db = qaDb(app);
  return db.runTransaction(async (tx) => {
    const ctx = await therapyAccess(db, tx, request, therapyId, role);
    const consent = (await tx.get(consentRef(db, therapyId))).data();
    const revision = allowedConsent(consent, ctx) ? consent.revision : null;
    const sourceVersion = async () => sourceStamps(
        await sourceSnapshots(db, tx, ctx, true),
    );
    return work({db, tx, ctx, revision, sourceVersion});
  });
}

module.exports = {
  withAiRecordAuthority28QA, projectAiContextForUse28QA, storedTherapyAccess,
  localAiContext28Enabled, currentDraftAuthority28QA,
  manageAiContextConsent28, manageAiOrientation28,
  prepareAiContext28QA, readAiContextForUse28QA, withAiContextAuthority28QA,
};
