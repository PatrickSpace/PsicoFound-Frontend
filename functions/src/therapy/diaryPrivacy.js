const {FieldPath, FieldValue, getFirestore} =
  require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {diaryCollection, manualDiaryEnabled} = require("./manualDiary");
const {resolveSchedule} = require("../appointments/schedulePolicy.mjs");
const {evolutionEnabled, validDiaryShare, projectDiary} =
  require("./diaryProjection");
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
    const {therapy} = await diaryProfessionalContext(db, tx, request);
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
    if (diary) {
      const evolution = await evolutionEnabled(db, tx);
      return sharedDiaryPage(tx, query, therapy, {
        manual, evolution, permissionRevision: consent.revision,
      }, pageSize);
    }
    const snapshot = await tx.get(query);
    const documents = snapshot.docs.slice(0, pageSize);
    return {
      items: documents.filter((doc) => canReturnHistory(doc, therapy, shared))
          .map((doc) => serializable(doc.data(), doc.id)),
      hasMore: snapshot.size > pageSize,
      cursor: documents.at(-1)?.id || "",
    };
  });
}

async function diaryProfessionalContext(db, tx, request) {
  const {therapy, uid} = await context(
      {...request, data: {mode: "psychologist"}}, tx, request.data.therapyId,
  );
  const [userSnap, professionalSnap] = await tx.getAll(
      db.doc(`users/${uid}`), db.doc(`therapists/${therapy.terapeutaId}`),
  );
  const user = userSnap.data() || {};
  const active = professionalSnap.data()?.activo;
  const hasRole = (Array.isArray(user.roles) &&
    user.roles.includes("psychologist")) || user.rol === "psicologo";
  if (!hasRole || (active !== undefined && active !== true)) {
    throw new HttpsError("permission-denied", "Terapia no autorizada.");
  }
  return {therapy, uid};
}

async function sharedDiaryPage(tx, query, therapy, options, pageSize) {
  const items = [];
  // Return an authorized cursor even when private entries separate two pages.
  const limit = pageSize + 1;
  let page = query;
  while (items.length < limit) {
    const snapshot = await tx.get(page);
    for (const doc of snapshot.docs) {
      const projected = projectDiary(doc.data(), therapy, options);
      if (projected) {
        if (options.evolution) {
          projected.permissionRevision = options.permissionRevision;
          projected.sharingRevision = doc.data().sharingRevision || 0;
          projected.kind = options.manual ? "manual_diary" : "diary";
        }
        const useLegacyShape = !options.evolution &&
          !Object.hasOwn(doc.data(), "sharedDiaryFields");
        const data = useLegacyShape ? doc.data() : projected;
        items.push(serializable(data, doc.id));
      }
      if (items.length === limit) break;
    }
    if (snapshot.size < limit) break;
    page = query.startAfter(snapshot.docs.at(-1));
  }
  const result = items.slice(0, pageSize);
  return {
    items: result, hasMore: items.length > pageSize,
    cursor: result.at(-1)?.id || "",
  };
}

function dateMillis(input) {
  return typeof input?.toMillis === "function" ?
    input.toMillis() : Date.parse(input);
}

async function lastSession(db, tx, therapy) {
  const visits = await tx.get(db.collection("citas")
      .where("terapiaId", "==", therapy.id));
  const now = Date.now();
  const dates = visits.docs.map((doc) => doc.data()).filter((visit) =>
    visit.estado === "realizada" && visit.pacienteUid === therapy.pacienteUid &&
    visit.terapeutaId === therapy.terapeutaId).map((visit) => {
    const attended = dateMillis(visit.attendedAt);
    const scheduled = resolveSchedule(visit).start?.getTime();
    return [attended, scheduled, dateMillis(visit.completedAt)]
        .find((value) => Number.isFinite(value) && value <= now);
  }).filter(Number.isFinite);
  return dates.length ? new Date(Math.max(...dates)).toISOString() : "";
}

async function manageDiaryEvolution(request) {
  const data = request.data || {};
  const db = getFirestore();
  return db.runTransaction(async (tx) => {
    if (!await evolutionEnabled(db, tx)) {
      throw new HttpsError("failed-precondition", "Evolución inactiva.");
    }
    if (data.action === "share_fields") {
      return updateSharedFields(db, tx, request);
    }
    const {therapy, uid} = await diaryProfessionalContext(db, tx, request);
    const consent = await readConsent(db, tx, therapy);
    const authorized = therapy.estado === "activo" && consent.shared;
    if (data.action === "session_boundary") {
      return {
        authorized, permissionRevision: consent.revision,
        since: authorized ? await lastSession(db, tx, therapy) : "",
      };
    }
    if (!authorized) throw deniedEntry();
    return professionalNote(db, tx, data, therapy, uid, consent.revision);
  });
}

function deniedEntry() {
  return new HttpsError("permission-denied", "Registro no disponible.");
}

function entryId(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,260}$/.test(value)) {
    throw new HttpsError("invalid-argument", "Registro inválido.");
  }
  return value;
}

async function updateSharedFields(db, tx, request) {
  const data = request.data;
  const {therapy, uid} = await context(
      {...request, data: {mode: "patient"}}, tx, data.therapyId,
  );
  if (therapy.estado !== "activo") throw deniedEntry();
  if (!validDiaryShare(data.fields)) {
    throw new HttpsError("invalid-argument", "Selecciona campos del diario.");
  }
  const ref = db.collection(diaryCollection).doc(entryId(data.entryId));
  const entry = (await tx.get(ref)).data();
  if (entry?.pacienteUid !== uid || entry.terapiaId !== therapy.id ||
      entry.terapeutaId !== therapy.terapeutaId || entry.archived === true) {
    throw deniedEntry();
  }
  const revision = entry.sharingRevision || 0;
  if (data.revision !== revision) {
    throw new HttpsError("aborted", "El permiso cambió. Recarga el diario.");
  }
  const now = FieldValue.serverTimestamp();
  tx.create(ref.collection("sharing_audit").doc(String(revision + 1)), {
    actorUid: uid, fields: data.fields, changedAt: now,
  });
  tx.update(ref, {
    sharedDiaryFields: data.fields, sharingRevision: revision + 1,
  });
  return {fields: data.fields, revision: revision + 1};
}

async function professionalNote(db, tx, data, therapy, uid, consentRevision) {
  if (!["get_note", "save_note"].includes(data.action) ||
      !["manual_diary", "diary"].includes(data.kind)) {
    throw new HttpsError("invalid-argument", "Acción no disponible.");
  }
  const manual = data.kind === "manual_diary";
  const collection = manual ? diaryCollection : "emotional_checkins";
  const entryRef = db.collection(collection).doc(entryId(data.entryId));
  const entry = (await tx.get(entryRef)).data();
  if (!entry || !projectDiary(entry, therapy, {manual, evolution: true})) {
    throw deniedEntry();
  }
  const version = entry.version || 1;
  const note = db.doc(`diary_professional_notes/${uid}`)
      .collection("therapies").doc(therapy.id)
      .collection("entries").doc(`${data.kind}_${entryRef.id}`)
      .collection("versions").doc(String(version));
  const prior = (await tx.get(note)).data();
  const revision = prior?.revision || 0;
  if (data.action === "get_note") {
    return {note: prior?.note || "", revision};
  }
  if (data.entryVersion !== version ||
      data.permissionRevision !== consentRevision ||
      data.sharingRevision !== (entry.sharingRevision || 0) ||
      data.revision !== revision) {
    throw new HttpsError("aborted", "El registro cambió. Recarga el diario.");
  }
  const value = typeof data.note === "string" ? data.note.trim() : "";
  if (!value || value.length > 2000) {
    throw new HttpsError("invalid-argument", "Escribe hasta 2000 caracteres.");
  }
  tx.set(note, {
    note: value, revision: revision + 1, entryVersion: version,
    authorUid: uid, therapyId: therapy.id, entryId: entryRef.id,
    updatedAt: FieldValue.serverTimestamp(),
  });
  return {note: value, revision: revision + 1};
}

function serializable(data, id) {
  const fields = {...data};
  delete fields.requestHash;
  for (const key of ["createdAt", "updatedAt", "occurredAt"]) {
    if (typeof fields[key]?.toDate === "function") {
      fields[key] = fields[key].toDate().toISOString();
    } else if (fields[key] === undefined) {
      delete fields[key];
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
  getPrivacy17ContinuityLink, manageDiaryEvolution,
};
