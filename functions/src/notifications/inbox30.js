const {createHash} = require("node:crypto");
const {getApp} = require("firebase-admin/app");
const {getFirestore, Timestamp} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {requirePatientRole} = require("../accounts/accessPolicy");
const {rolesOf} = require("../accounts/rolesOf");

const PROJECT = "demo-lurems-followup";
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
const MAX_MS = 8_640_000_000_000_000;

function localInbox30Enabled(env = process.env) {
  return env.ENABLE_NOTIFICATION_CENTER_30_QA === "true" &&
    env.FUNCTIONS_EMULATOR === "true" &&
    env.GCLOUD_PROJECT === PROJECT &&
    env.FIRESTORE_EMULATOR_HOST === "127.0.0.1:8080" &&
    env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
}

function denied() {
  return new HttpsError("permission-denied", "Aviso no disponible.");
}

function inbox(app) {
  if (!localInbox30Enabled() || app.options.projectId !== PROJECT) {
    throw new HttpsError("failed-precondition", "Bandeja solo en QA local.");
  }
  return getFirestore(app);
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

async function reviewAssignment(tx, db, uid, therapyId) {
  const therapy = (await tx.get(db.doc(`terapias/${therapyId}`))).data();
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

function orderKey(rank, createdAtMs, id) {
  return `${rank}-${String(MAX_MS - createdAtMs).padStart(16, "0")}-${id}`;
}

function present(doc, mode) {
  const value = doc.data();
  const template = TEMPLATES[value.priority];
  return {
    id: doc.id, priority: value.priority, title: template.title,
    actionPath: template.action === "sessions" ?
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
        mode !== "psychologist" || priority !== "urgent")) ||
      typeof eventId !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(eventId) ||
      typeof priority !== "string" || !Object.hasOwn(TEMPLATES, priority) ||
      !Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs > 253402300799999) {
    throw new TypeError("Invalid synthetic notification.");
  }
  const id = createHash("sha256").update(eventId).digest("hex");
  const ref = items(db, recipientUid, mode).doc(id);
  return db.runTransaction(async (tx) => {
    await requireInboxRole(tx, db, recipientUid, mode);
    const prior = (await tx.get(ref)).data();
    if (prior) {
      if (prior.priority !== priority ||
          prior.reviewScope?.therapyId !== therapyId) {
        throw new Error("Conflicting notification event replay.");
      }
      return {id, created: false};
    }
    const reviewScope = therapyId === undefined ? null :
      await reviewAssignment(tx, db, recipientUid, therapyId);
    tx.create(ref, {
      ...(reviewScope ? {reviewScope} : {}),
      priority, createdAt: Timestamp.fromMillis(nowMs), readAt: null,
      orderKey: orderKey(TEMPLATES[priority].rank, nowMs, id),
    });
    return {id, created: true};
  });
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
    const visible = page.docs.slice(0, PAGE_SIZE);
    return {
      items: visible.map((doc) => present(doc, mode)),
      unreadCount: count.data().count,
      nextCursor: page.size > PAGE_SIZE ?
        visible.at(-1).get("orderKey") : null,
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
    if (!doc.exists) throw denied();
    const prior = doc.get("readAt");
    if (prior) return {readAtMs: prior.toMillis()};
    const readAt = Timestamp.now();
    tx.update(ref, {readAt});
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
    if (notice?.priority !== "urgent" || !isDocId(scope?.therapyId)) {
      throw denied();
    }
    const current = await reviewAssignment(tx, db, uid, scope.therapyId);
    if (scope.therapistId !== current.therapistId) throw denied();
    if (notice.reviewedAt) return {reviewedAtMs: notice.reviewedAt.toMillis()};
    const reviewedAt = Timestamp.now();
    tx.update(ref, {
      reviewedAt,
      reviewedBy: {uid, mode, therapistId: current.therapistId},
    });
    return {reviewedAtMs: reviewedAt.toMillis()};
  });
}

module.exports = {
  localInbox30Enabled, enqueueNotification30QA,
  listNotificationCenter30, markNotificationCenter30Read,
  confirmNotificationCenter30Review,
};
