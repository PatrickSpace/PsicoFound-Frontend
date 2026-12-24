const {FieldPath, FieldValue, getFirestore} =
  require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {diaryCollection, manualDiaryEnabled} = require("./manualDiary");
const {context} = require("./followupHandlers");

const {privacyEnabled} = require("../accounts/privacy17Gate");

async function requireQa(db, tx) {
  if (!await privacyEnabled(db, tx)) {
    throw new HttpsError(
        "failed-precondition", "Privacidad por terapia está desactivada.",
    );
  }
}

async function readConsent(db, tx, therapy) {
  const ref = db.doc(`therapy_diary_consents/${therapy.id}`);
  const consent = (await tx.get(ref)).data();
  const sameLink = consent?.patientUid === therapy.pacienteUid &&
    consent?.therapistId === therapy.terapeutaId;
  return {
    ref,
    revision: consent?.revision || 0,
    shared: sameLink && consent.shared === true,
  };
}

async function manageTherapyDiarySharing(request) {
  const data = request.data || {};
  const db = getFirestore();
  return db.runTransaction(async (tx) => {
    await requireQa(db, tx);
    const {therapy, uid} = await context(
        {...request, data: {mode: "patient"}}, tx, data.therapyId,
    );
    if (therapy.estado !== "activo") {
      throw new HttpsError("failed-precondition", "Activa la terapia primero.");
    }
    const consent = await readConsent(db, tx, therapy);
    if (data.action === "status") {
      return {shared: consent.shared, revision: consent.revision};
    }
    if (!["withdraw", "share"].includes(data.action) ||
      !Number.isSafeInteger(data.revision) ||
      (data.action === "share" && data.confirmShare !== true)) {
      throw new HttpsError("invalid-argument", "Confirma el permiso.");
    }
    if (data.revision !== consent.revision) {
      throw new HttpsError("aborted", "Vuelve a cargar la configuración.");
    }
    const shared = data.action === "share";
    if (shared === consent.shared) return {shared, revision: consent.revision};
    const revision = consent.revision + 1;
    const now = FieldValue.serverTimestamp();
    tx.set(consent.ref, {
      patientUid: uid, therapistId: therapy.terapeutaId,
      shared, revision, updatedAt: now,
    });
    tx.create(consent.ref.collection("revisions").doc(String(revision)), {
      patientUid: uid, therapistId: therapy.terapeutaId,
      shared, revision, updatedAt: now,
    });
    return {shared, revision};
  });
}

const NON_DIARY_SOURCES = new Set([
  "appointment", "therapy", "therapy_goal", "exercise", "payment",
]);
function canReturnHistory(doc, therapy, shared) {
  const event = doc.data();
  if (event.pacienteUid !== therapy.pacienteUid) return false;
  const diary = doc.id.startsWith("emotion_") || event.metadata?.checkinId ||
    event.sourceType === "emotional_checkin" ||
    String(event.eventType || "").startsWith("emotional_");
  if (diary) return shared && event.terapeutaId === therapy.terapeutaId;
  return shared || NON_DIARY_SOURCES.has(event.sourceType);
}

async function readPrivacyProtectedTherapyPage(request) {
  const data = request.data || {};
  if (!["diary", "manual_diary", "history"].includes(data.kind) ||
    [data.cursor, data.sourceId].some((value) => value !== undefined &&
      (typeof value !== "string" || value.length > 1500 ||
        value.includes("/")))) {
    throw new HttpsError("invalid-argument", "Página inválida.");
  }
  const db = getFirestore();
  return db.runTransaction(async (tx) => {
    await requireQa(db, tx);
    const {therapy, uid} = await context(
        {...request, data: {mode: "psychologist"}}, tx, data.therapyId,
    );
    const [userSnap, professionalSnap] = await tx.getAll(
        db.doc(`users/${uid}`), db.doc(`therapists/${therapy.terapeutaId}`),
    );
    const user = userSnap.data() || {};
    const active = professionalSnap.data()?.activo;
    const hasRole = (Array.isArray(user.roles) &&
      user.roles.includes("psychologist")) || user.rol === "psicologo";
    if (!hasRole ||
      (active !== undefined && active !== true)) {
      throw new HttpsError("permission-denied", "Terapia no autorizada.");
    }
    const manualEnabled = await manualDiaryEnabled(db, tx);
    const manual = data.kind === "manual_diary";
    if (manual && !manualEnabled) {
      throw new HttpsError("failed-precondition", "Diario manual inactivo.");
    }
    const consent = await readConsent(db, tx, therapy);
    const shared = consent.shared &&
      (!manualEnabled || therapy.estado === "activo");
    const diary = manual || data.kind === "diary";
    if (diary && !shared) return {items: [], hasMore: false};
    const pageSize = 50;
    const collection = manual ? diaryCollection :
      diary ? "emotional_checkins" : "longitudinal_history";
    let query = db.collection(collection)
        .where("terapiaId", "==", therapy.id);
    if (!diary && data.sourceId) {
      query = query.where("sourceId", "==", data.sourceId);
    }
    query = query.orderBy(FieldPath.documentId()).limit(pageSize + 1);
    if (data.cursor) query = query.startAfter(data.cursor);
    const snapshot = await tx.get(query);
    const documents = snapshot.docs.slice(0, pageSize);
    return {
      items: documents.filter((doc) => {
        if (!diary) return canReturnHistory(doc, therapy, shared);
        const item = doc.data();
        return (!manual || item.archived !== true) &&
          item.pacienteUid === therapy.pacienteUid &&
          item.terapeutaId === therapy.terapeutaId;
      }).map((doc) => serializable(doc.data(), doc.id)),
      hasMore: snapshot.size > pageSize,
      cursor: documents.at(-1)?.id || "",
    };
  });
}

function serializable(data, id) {
  const fields = {...data};
  delete fields.requestHash;
  for (const key of ["createdAt", "updatedAt", "occurredAt"]) {
    if (typeof fields[key]?.toDate === "function") {
      fields[key] = fields[key].toDate().toISOString();
    }
  }
  return {...fields, id};
}

async function getPrivacy17ContinuityLink(request) {
  const therapyId = request.data?.therapyId;
  const db = getFirestore();
  return db.runTransaction(async (tx) => {
    await requireQa(db, tx);
    const {therapy, uid} = await context(
        {...request, data: {mode: "patient"}}, tx, therapyId,
    );
    if (therapy.estado !== "activo") return {previousTherapyId: ""};
    const pointer = (await tx.get(db.doc(
        `privacy_17_continuity/${therapy.id}`,
    ))).data();
    if (pointer?.patientUid !== uid || pointer.reason !== "professional_exit" ||
      typeof pointer.previousTherapyId !== "string" ||
      !/^[^/]{1,128}$/.test(pointer.previousTherapyId)) {
      return {previousTherapyId: ""};
    }
    const previous = (await tx.get(db.doc(
        `terapias/${pointer.previousTherapyId}`,
    ))).data();
    const ownedClosedTherapy = previous?.pacienteUid === uid &&
      previous.terapeutaId && previous.terapeutaId !== therapy.terapeutaId &&
      ["finalizado", "cancelado"].includes(previous.estado);
    const previousTherapyId = ownedClosedTherapy ?
      pointer.previousTherapyId : "";
    return {previousTherapyId};
  });
}

module.exports = {
  manageTherapyDiarySharing, readPrivacyProtectedTherapyPage,
  getPrivacy17ContinuityLink,
};
