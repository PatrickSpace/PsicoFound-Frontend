const {createHash, randomUUID} = require("node:crypto");
const {getApp} = require("firebase-admin/app");
const {FieldValue, Timestamp} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {
  prepareAiContext28QA, projectAiContextForUse28QA,
} = require("./aiContext28");
const {requireActiveAuth} = require("./aiConsumer28");
const {localAiDraft28Enabled, inactiveReason} = require("./aiDraft28");
const {manualDiaryPayload} = require("./manualDiary");
const {draftRef, archiveDraft} = require("./aiDraftStorage28");

const actions = {
  prepare: ["draftId", "draftVersion"],
  edit: ["draftId", "draftVersion", "previewId", "revision", "operationId",
    "emotion", "intensity", "emotions", "notes"],
  confirm: ["draftId", "draftVersion", "previewId", "revision", "operationId",
    "confirm"],
  discard: ["draftId", "draftVersion", "previewId", "revision"],
  read: ["summaryId"],
};

function localAiSummary28Enabled(env = process.env) {
  return env.ENABLE_AI_SUMMARY_28_QA === "true" && localAiDraft28Enabled(env);
}

function requireQa(app) {
  if (!localAiSummary28Enabled() ||
      app.options.projectId !== process.env.GCLOUD_PROJECT) {
    throw new HttpsError("failed-precondition", "Ficha solo en QA local.");
  }
}

function conflict() {
  return new HttpsError("aborted", "La ficha cambió. Vuelve a prepararla.");
}

function invalid() {
  return new HttpsError("invalid-argument", "Revisa los datos de la ficha.");
}

function multiEmotionEnabled() {
  return process.env.ENABLE_AI_SUMMARY_MULTI_EMOTION_28_QA === "true" &&
    localAiSummary28Enabled();
}

function input(data) {
  const {action} = data || {};
  if (!Object.hasOwn(actions, action) || Object.keys(data).some((key) =>
    !["action", "therapyId", ...actions[action]].includes(key))) {
    throw invalid();
  }
  if (action === "edit" && !multiEmotionEnabled() &&
      Object.hasOwn(data, "emotions")) throw invalid();
  if (action === "edit" && multiEmotionEnabled() &&
      (Object.hasOwn(data, "emotion") || Object.hasOwn(data, "intensity"))) {
    throw invalid();
  }
  for (const field of actions[action]) {
    const value = data[field];
    if (["draftVersion", "revision"].includes(field)) {
      if (!Number.isSafeInteger(value) || value < 0) throw invalid();
    } else if (!["emotion", "intensity", "emotions", "notes", "confirm"]
        .includes(field)) {
      if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{12,64}$/.test(value)) {
        throw invalid();
      }
    }
  }
  if (action === "confirm" && data.confirm !== true) throw invalid();
  if (action !== "edit") return data;
  if (multiEmotionEnabled()) {
    if (typeof data.notes !== "string" || data.notes.length > 1200) {
      throw invalid();
    }
    let emotions;
    try {
      emotions = manualDiaryPayload({emotions: data.emotions}).emotions;
    } catch {
      throw invalid();
    }
    return {...data, content: {emotions, notes: data.notes.trim()}};
  }
  if (typeof data.emotion !== "string" || !data.emotion.trim() ||
      data.emotion.length > 80 || !Number.isInteger(data.intensity) ||
      data.intensity < 1 || data.intensity > 10 ||
      typeof data.notes !== "string" || data.notes.length > 1200) {
    throw invalid();
  }
  return {...data, content: {
    emotion: data.emotion.trim(), intensity: data.intensity,
    notes: data.notes.trim(),
  }};
}

function seedSummary(context, sourceVersion) {
  const sources = createHash("sha256").update(JSON.stringify(sourceVersion))
      .digest("hex");
  if (multiEmotionEnabled()) {
    return {sources, content: {emotions: [], notes: ""}};
  }
  const mood = context.diary.find((entry) => entry.emotions.length)
      ?.emotions[0];
  return {sources, content: {
    emotion: mood?.mood || "", intensity: mood?.intensity ?? null, notes: "",
  }};
}

function summaryRef(db, id) {
  return db.collection("therapy_ai_summaries_qa").doc(id);
}

function privateAuthority(access, row, sources) {
  if (row?.ownerUid !== access.ctx.pacienteUid ||
      row.therapyId !== access.ctx.therapyId ||
      row.consentRevision !== access.revision ||
      row.accessVersion !== access.ctx.accessVersion ||
      row.sources !== sources) {
    throw new HttpsError("permission-denied", "Ficha no disponible.");
  }
}

function receipt(id, row) {
  return {state: "saved", summaryId: id, revision: row.revision,
    confirmedAtMs: row.confirmedAt.toMillis()};
}

function publicContent(content) {
  if (Array.isArray(content.emotions)) {
    if (!multiEmotionEnabled()) throw conflict();
    return {emotions: content.emotions.map(({mood, intensity}) =>
      ({mood, intensity})), notes: content.notes};
  }
  return {emotion: content.emotion, intensity: content.intensity,
    notes: content.notes};
}

function previewResponse(row, preview) {
  return {state: "preview", draftId: row.id, draftVersion: row.version,
    previewId: preview.id, revision: preview.revision,
    ...publicContent(preview.content)};
}

function checkDraft(row, access, data, now) {
  if (row?.state !== "active" || row.id !== data.draftId ||
      row.version !== data.draftVersion ||
      inactiveReason(row, access, now)) throw conflict();
}

function prepare(access, data, seed, draft, now) {
  const row = draft.data();
  checkDraft(row, access, data, now);
  const previous = row.summaryPreview;
  if (previous?.draftVersion === row.version &&
      previous.sources === seed.sources &&
      Array.isArray(previous.content?.emotions) === multiEmotionEnabled()) {
    return previewResponse(row, previous);
  }
  const preview = {
    id: randomUUID(), draftVersion: row.version, sources: seed.sources,
    revision: 0, content: seed.content, history: [], updatedAt: now,
  };
  access.tx.update(draft.ref, {summaryPreview: preview});
  return previewResponse(row, preview);
}

function edit(access, draft, preview, data, now) {
  const prior = [preview, ...preview.history]
      .find((item) => item.operationId === data.operationId);
  if (prior) {
    if (prior.revision !== data.revision + 1 ||
        Object.keys(data.content).some((key) =>
          JSON.stringify(prior.content[key]) !==
            JSON.stringify(data.content[key]))) {
      throw new HttpsError("already-exists", "Identificador en uso.");
    }
    return previewResponse(draft.data(), preview);
  }
  if (preview.revision !== data.revision) throw conflict();
  if (preview.history.length >= 12) {
    throw new HttpsError("resource-exhausted", "Ficha de prueba completa.");
  }
  const {revision, content, updatedAt, operationId} = preview;
  const history = [...preview.history, {revision, content, updatedAt,
    ...(operationId ? {operationId} : {})}];
  const next = {...preview, history, content: data.content,
    revision: revision + 1, operationId: data.operationId, updatedAt: now};
  access.tx.update(draft.ref, {summaryPreview: next});
  return previewResponse(draft.data(), next);
}

function save(access, ref, draft, data, preview, now) {
  const row = draft.data();
  if (multiEmotionEnabled() ?
    !Array.isArray(preview.content.emotions) ||
      !preview.content.emotions.length :
    !preview.content.emotion || preview.content.intensity === null) {
    throw invalid();
  }
  const fence = {
    therapyId: access.ctx.therapyId, ownerUid: access.ctx.pacienteUid,
    consentRevision: access.revision, accessVersion: access.ctx.accessVersion,
    visibility: "patient", confirmedAt: now,
  };
  const saved = {...fence, content: preview.content,
    corrections: preview.history, sources: preview.sources,
    previewId: preview.id, revision: preview.revision,
    draftVersion: row.version, confirmOperationId: data.operationId,
  };
  access.tx.create(ref, saved);
  // The summary reader never reads this collection.
  const conversation = access.db.collection("therapy_ai_conversations_qa")
      .doc(row.id);
  access.tx.create(conversation, {
    ...fence, turns: row.turns.map(({text, answer, atMs}) => ({
      text, answer, atMs,
    })),
  });
  archiveDraft(access.tx, draft, "confirmed", now);
  return receipt(ref.id, saved);
}

async function apply(access, data, seed) {
  if (data.action === "read") {
    const saved = await access.tx.get(summaryRef(access.db, data.summaryId));
    const row = saved.data();
    privateAuthority(access, row, seed.sources);
    return {...receipt(saved.id, row), ...publicContent(row.content)};
  }
  const ref = draftRef(access.db, access.ctx.therapyId);
  const draft = await access.tx.get(ref);
  const row = draft.data();
  const now = Timestamp.now();
  if (data.action === "prepare") return prepare(access, data, seed, draft, now);

  const finalRef = summaryRef(access.db, data.draftId);
  if (data.action === "confirm") {
    const existing = (await access.tx.get(finalRef)).data();
    if (existing) {
      privateAuthority(access, existing, seed.sources);
      if (existing.draftVersion !== data.draftVersion ||
          existing.previewId !== data.previewId ||
          existing.revision !== data.revision ||
          existing.confirmOperationId !== data.operationId) throw conflict();
      return receipt(finalRef.id, existing);
    }
  }
  checkDraft(row, access, data, now);
  const preview = row.summaryPreview;
  if (data.action === "discard" && !preview &&
      row.summaryDiscarded?.previewId === data.previewId &&
      row.summaryDiscarded.revision === data.revision) {
    return {state: "discarded"};
  }
  if (preview?.id !== data.previewId ||
      preview.draftVersion !== row.version ||
      preview.sources !== seed.sources) throw conflict();
  if (data.action === "edit") return edit(access, draft, preview, data, now);
  if (preview.revision !== data.revision) throw conflict();
  if (data.action === "discard") {
    access.tx.update(ref, {
      summaryPreview: FieldValue.delete(),
      summaryDiscarded: {previewId: preview.id, revision: preview.revision},
    });
    return {state: "discarded"};
  }
  return save(access, finalRef, draft, data, preview, now);
}

async function manageAiSummary28(request, app = getApp()) {
  requireQa(app);
  if (!request.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const data = input(request.data);
  await requireActiveAuth(app, request.auth.uid);
  const ticket = await prepareAiContext28QA(app, request, data.therapyId);
  return projectAiContextForUse28QA(app, request, ticket, seedSummary, {
    afterContext: (access, seed) => {
      requireQa(app);
      return apply(access, data, seed);
    },
  });
}

module.exports = {localAiSummary28Enabled, manageAiSummary28,
  _test: {input, seedSummary, edit, previewResponse}};
