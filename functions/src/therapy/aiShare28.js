const {createHash} = require("node:crypto");
const {getApp} = require("firebase-admin/app");
const {FieldValue} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {rolesOf} = require("../accounts/rolesOf");
const {localAiSummary28Enabled} = require("./aiSummary28");
const {withAiRecordAuthority28QA} = require("./aiContext28");
const {requireActiveAuth} = require("./aiConsumer28");

const summaryCollection = "therapy_ai_summaries_qa";
const chatCollection = "therapy_ai_conversations_qa";
const shareCollection = "therapy_ai_record_shares_qa";
const recordFields = ["therapyId", "ownerUid", "confirmedAt", "visibility",
  "accessVersion", "consentRevision"];
const fields = {
  status: [],
  read: ["resource"],
  set: ["revision", "authorityVersion", "summary", "conversation",
    "operationId", "confirm"],
};

function localAiShare28Enabled(env = process.env) {
  return env.ENABLE_AI_SHARE_28_QA === "true" && localAiSummary28Enabled(env);
}

function denied() {
  return new HttpsError("permission-denied", "Registro no disponible.");
}

function conflict() {
  return new HttpsError("aborted", "El permiso cambió. Vuelve a consultarlo.");
}

function input(data) {
  const {action} = data || {};
  const id = (value) => typeof value === "string" &&
    /^[A-Za-z0-9_-]{12,64}$/.test(value) && !/^__.*__$/.test(value);
  if (!Object.hasOwn(fields, action) || !id(data.recordId)) {
    throw new HttpsError("invalid-argument", "Solicitud de acceso inválida.");
  }
  const keys = ["action", "therapyId", "recordId", ...fields[action]];
  if (Object.keys(data).some((key) => !keys.includes(key)) ||
      (action === "read" &&
        !["summary", "conversation"].includes(data.resource)) ||
      (action === "set" &&
        (!Number.isSafeInteger(data.revision) ||
        data.revision < 0 || !id(data.operationId) ||
        typeof data.authorityVersion !== "string" ||
        !/^[a-f0-9]{64}$/.test(data.authorityVersion) ||
        data.confirm !== true ||
        typeof data.summary !== "boolean" ||
        typeof data.conversation !== "boolean"))) {
    throw new HttpsError("invalid-argument", "Solicitud de acceso inválida.");
  }
  return data;
}

function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function isAdmin(user) {
  return user?.admin === true || rolesOf(user ?? {}).includes("admin");
}

async function authority(access, uid, data) {
  const {tx, db, ctx, revision} = access;
  const summary = db.collection(summaryCollection).doc(data.recordId);
  const conversation = db.collection(chatCollection).doc(data.recordId);
  const share = db.collection(shareCollection).doc(data.recordId);
  const diaryRef = db.doc(`therapy_diary_consents/${ctx.therapyId}`);
  const [summaryDoc, conversationDoc] = await tx.getAll(summary, conversation, {
    fieldMask: [...recordFields, "sources"],
  });
  const [user, diary, prior] = await tx.getAll(
      db.doc(`users/${uid}`), diaryRef, share,
  );

  const paired = [summaryDoc, conversationDoc].every((doc) =>
    doc.get("therapyId") === ctx.therapyId &&
    doc.get("ownerUid") === ctx.pacienteUid &&
    doc.get("visibility") === "patient" &&
    doc.get("confirmedAt")?.isEqual(summaryDoc.get("confirmedAt")));
  if (!paired || isAdmin(user.data())) {
    throw denied();
  }
  const diaryRevision = diary.get("revision");
  const diaryShared = Number.isSafeInteger(diaryRevision) &&
    diaryRevision > 0 && diary.get("shared") === true &&
    diary.get("patientUid") === ctx.pacienteUid &&
    diary.get("therapistId") === ctx.terapeutaId;
  const authorityVersion = digest([ctx.link, ctx.accessVersion, revision,
    diaryRevision, diary.updateTime?.seconds, diary.updateTime?.nanoseconds]);

  const recordCurrent = revision !== null &&
    [summaryDoc, conversationDoc].every((doc) =>
      doc.get("consentRevision") === revision &&
      doc.get("accessVersion") === ctx.accessVersion);
  const eligible = Boolean(diaryShared && recordCurrent &&
    summaryDoc.get("sources") === digest(await access.sourceVersion()));
  const row = prior.data();
  const active = eligible && row?.authorityVersion === authorityVersion;
  const state = {
    authorityVersion, eligible, revision: row?.revision ?? 0,
    summary: active && row.summary === true,
    conversation: active && row.conversation === true,
  };
  return {summaryDoc, conversationDoc, share, row, state};
}

function save(access, authority, data) {
  const {state, share, row} = authority;
  if (row?.operationId === data.operationId) {
    if (row.revision !== data.revision + 1 || row.summary !== data.summary ||
        row.conversation !== data.conversation ||
        row.authorityVersion !== data.authorityVersion) throw conflict();
    return state;
  }
  if (data.revision !== state.revision ||
      data.authorityVersion !== state.authorityVersion) throw conflict();
  if ((data.summary || data.conversation) && !state.eligible) throw denied();

  const next = {
    revision: state.revision + 1, summary: data.summary,
    conversation: data.conversation, authorityVersion: state.authorityVersion,
  };
  const audit = {
    revision: next.revision, summary: next.summary,
    conversation: next.conversation, actorUid: access.ctx.pacienteUid,
    therapyId: access.ctx.therapyId, therapistId: access.ctx.terapeutaId,
    updatedAt: FieldValue.serverTimestamp(),
  };
  access.tx.set(share, {...audit, ...next, operationId: data.operationId});
  access.tx.create(share.collection("revisions").doc(String(next.revision)),
      audit);
  return {...state, ...next};
}

async function read(tx, access, resource) {
  if (!access.state[resource]) throw denied();
  const isSummary = resource === "summary";
  const ref = isSummary ? access.summaryDoc.ref : access.conversationDoc.ref;
  const [doc] = await tx.getAll(ref, {
    fieldMask: isSummary ?
      ["content.emotion", "content.intensity", "content.notes"] : ["turns"],
  });
  const confirmedAtMs = access.summaryDoc.get("confirmedAt").toMillis();
  if (isSummary) {
    const {emotion, intensity, notes} = doc.get("content");
    return {resource, confirmedAtMs, emotion, intensity, notes};
  }
  const turns = doc.get("turns").map(({text, answer, atMs}) => ({
    text, answer, atMs,
  }));
  return {resource, confirmedAtMs, turns};
}

async function manageAiShare28(request, app = getApp()) {
  if (!localAiShare28Enabled() ||
      app.options.projectId !== process.env.GCLOUD_PROJECT) {
    throw new HttpsError("failed-precondition", "Acceso IA solo en QA local.");
  }
  if (!request.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const data = input(request.data);
  const claims = await requireActiveAuth(app, request.auth.uid);
  if (isAdmin(request.auth.token) || isAdmin(claims)) throw denied();
  const role = data.action === "read" ? "psychologist" : "patient";
  return withAiRecordAuthority28QA(
      app, request, data.therapyId, role, async (access) => {
        const authorized = await authority(access, request.auth.uid, data);
        if (data.action === "status") return authorized.state;
        if (data.action === "set") return save(access, authorized, data);
        return read(access.tx, authorized, data.resource);
      },
  );
}

module.exports = {localAiShare28Enabled, manageAiShare28};
