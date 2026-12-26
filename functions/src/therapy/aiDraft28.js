const {randomUUID} = require("node:crypto");
const {getApp} = require("firebase-admin/app");
const {getFirestore, Timestamp} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {
  localAiContext28Enabled, withAiContextAuthority28QA,
} = require("./aiContext28");
const {
  prepareAiConsumption28QA, consumeAiContext28QA, requireActiveAuth,
} = require("./aiConsumer28");
const {draftCollection, draftRef, archiveDraft} = require("./aiDraftStorage28");

const lifetimeMs = 24 * 60 * 60 * 1000;
const maxTurns = 12;
const fields = {
  resume: [],
  create: ["generation", "consentRevision", "operationId"],
  append: ["draftId", "version", "operationId", "text"],
  discard: ["draftId", "version"],
};

function localAiDraft28Enabled(env = process.env) {
  return env.ENABLE_AI_DRAFT_28_QA === "true" &&
    env.ENABLE_AI_CONSUMER_28_QA === "true" && localAiContext28Enabled(env);
}

function requireQa(app) {
  if (!localAiDraft28Enabled() ||
      app.options.projectId !== process.env.GCLOUD_PROJECT) {
    throw new HttpsError(
        "failed-precondition", "Borrador IA solo en QA local.",
    );
  }
}

function changed() {
  return new HttpsError("aborted", "El borrador cambió. Vuelve a abrirlo.");
}

function input(data) {
  const action = data?.action;
  if (!Object.hasOwn(fields, action) || Object.keys(data).some((key) =>
    !["action", "therapyId", ...fields[action]].includes(key))) {
    throw new HttpsError("invalid-argument", "Acción de borrador inválida.");
  }
  const required = fields[action];
  if (required.some((field) => {
    const value = data[field];
    if (["generation", "consentRevision", "version"].includes(field)) {
      return !Number.isSafeInteger(value) || value < 0;
    }
    if (field === "text") {
      return typeof value !== "string" || value.length > 1200 || !value.trim();
    }
    return typeof value !== "string" || !/^[A-Za-z0-9_-]{12,64}$/.test(value);
  })) throw new HttpsError("invalid-argument", "Datos de borrador inválidos.");
  return action === "append" ? {...data, text: data.text.trim()} : data;
}

function inactiveReason(row, access, now) {
  if (row?.state !== "active") return null;
  if (row.expiresAt.toMillis() <= now.toMillis()) return "expired";
  if (row.ownerUid !== access.ctx.pacienteUid ||
      row.consentRevision !== access.revision ||
      row.accessVersion !== access.ctx.accessVersion) {
    return "authority_changed";
  }
  return null;
}

function empty(row, revision) {
  return {state: "empty", generation: row?.generation ?? 0,
    consentRevision: revision};
}

function present(row) {
  return {
    state: "active", draftId: row.id, generation: row.generation,
    version: row.version, expiresAtMs: row.expiresAt.toMillis(),
    turns: row.turns.map(({text, answer, atMs}) => ({text, answer, atMs})),
  };
}

function openDraft(access, snapshot, data, now) {
  const row = snapshot.data();
  const {tx, ctx, revision} = access;
  const reason = inactiveReason(row, access, now);
  if (reason) {
    archiveDraft(tx, snapshot, reason, now);
    return empty(row, revision);
  }
  if (data.action === "resume") {
    return row?.state === "active" ? present(row) : empty(row, revision);
  }
  if (data.action === "discard") {
    if (row?.id !== data.draftId || row.ownerUid !== ctx.pacienteUid ||
        row.version !== data.version) throw changed();
    archiveDraft(tx, snapshot, "discarded", now);
    return empty(row, revision);
  }

  const generation = row?.generation ?? 0;
  if (data.consentRevision !== revision) throw changed();
  if (row?.state === "active" && row.generation === data.generation + 1 &&
      row.openOperationId === data.operationId) return present(row);
  if (row?.state === "active" || generation !== data.generation) {
    throw changed();
  }
  const next = {
    id: randomUUID(), ownerUid: ctx.pacienteUid, generation: generation + 1,
    consentRevision: revision, accessVersion: ctx.accessVersion,
    openOperationId: data.operationId, state: "active", version: 0,
    createdAt: now, updatedAt: now,
    expiresAt: Timestamp.fromMillis(now.toMillis() + lifetimeMs), turns: [],
  };
  tx.set(snapshot.ref, next);
  return present(next);
}

async function checkTurn(access, data) {
  const ref = draftRef(access.db, access.ctx.therapyId);
  const snapshot = await access.tx.get(ref);
  const row = snapshot.data();
  const now = Timestamp.now();
  if (row?.state !== "active" || row.id !== data.draftId ||
      inactiveReason(row, access, now)) throw changed();
  const index = row.turns.findIndex(
      (turn) => turn.operationId === data.operationId,
  );
  if (index !== -1) {
    if (index !== data.version || row.turns[index].text !== data.text) {
      throw new HttpsError("already-exists", "Identificador en uso.");
    }
    return {receipt: {draftId: row.id, version: index + 1}};
  }
  if (row.version !== data.version) throw changed();
  if (row.turns.length >= maxTurns) {
    throw new HttpsError("resource-exhausted", "Borrador completo.");
  }
  return {snapshot, row, now};
}

async function appendTurn(app, request, data, waitForResponse) {
  const preflight = await withAiContextAuthority28QA(
      app, request, data.therapyId, (access) => {
        requireQa(app);
        return checkTurn(access, data);
      },
  );
  if (preflight.receipt) return {state: "saved", ...preflight.receipt};
  const handle = await prepareAiConsumption28QA(app, request, data.therapyId);
  const result = await consumeAiContext28QA(app, request, handle, {
    waitForResponse, prompt: data.text,
    beforeContext: async (access) => {
      requireQa(app);
      await checkTurn(access, data);
    },
    commit: async (access, answer) => {
      requireQa(app);
      const turn = await checkTurn(access, data);
      if (turn.receipt) return turn.receipt;
      const {snapshot, row, now} = turn;
      const version = row.version + 1;
      access.tx.update(snapshot.ref, {
        turns: [...row.turns, {operationId: data.operationId,
          text: data.text, answer, atMs: now.toMillis()}],
        version, updatedAt: now,
      });
      return {draftId: row.id, version};
    },
  });
  return result.status === "accepted" ? {state: "saved", ...result.receipt} :
    {state: "discarded"};
}

async function manageAiDraft28(request, app = getApp(),
    {waitForResponse} = {}) {
  requireQa(app);
  if (!request.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const data = input(request.data);
  await requireActiveAuth(app, request.auth.uid);
  if (data.action === "append") {
    return appendTurn(app, request, data, waitForResponse);
  }
  return withAiContextAuthority28QA(
      app, request, data.therapyId, async (access) => {
        requireQa(app);
        const snap = await access.tx.get(draftRef(access.db, data.therapyId));
        return openDraft(access, snap, data, Timestamp.now());
      },
  );
}

// Explicit emulator maintenance only. The query and transaction read metadata.
async function expireAiDrafts28QA(app, {nowMs = Date.now(), limit = 25} = {}) {
  requireQa(app);
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 ||
      !Number.isInteger(limit) || limit < 1 || limit > 25) {
    throw new TypeError("Invalid QA retention page.");
  }
  const db = getFirestore(app);
  const now = Timestamp.fromMillis(nowMs);
  const page = await db.collection(draftCollection)
      .where("expiresAt", "<=", now).orderBy("expiresAt")
      .select("expiresAt").limit(limit + 1).get();
  let archived = 0;
  for (const doc of page.docs.slice(0, limit)) {
    archived += await db.runTransaction(async (tx) => {
      const [current] = await tx.getAll(doc.ref, {
        fieldMask: ["state", "id", "generation", "ownerUid", "version",
          "createdAt", "expiresAt"],
      });
      if (current.get("state") !== "active" ||
          current.get("expiresAt").toMillis() > nowMs) return 0;
      archiveDraft(tx, current, "expired", now);
      return 1;
    });
  }
  return {archived, hasMore: page.size > limit};
}

module.exports = {
  localAiDraft28Enabled, manageAiDraft28, expireAiDrafts28QA, inactiveReason,
};
