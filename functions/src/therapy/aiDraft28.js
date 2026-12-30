const {randomUUID} = require("node:crypto");
const {getApp} = require("firebase-admin/app");
const {Timestamp} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {
  localAiContext28Enabled, withAiContextAuthority28QA,
} = require("./aiContext28");
const {
  prepareAiConsumption28QA, consumeAiContext28QA, requireActiveAuth,
} = require("./aiConsumer28");
const {prepareCrisisNotification28QA} = require("../notifications/inbox30");
const {readCrisisAlertRevision28} = require("./crisisAlertConsent28");
const {getCrisisResult} = require("../safety/suicideRisk");
const {localCrisisLumisEnabled} = require("../lumis/usageLedger");
const {prepareOpenAi28Qa} = require("./aiOpenAi28Qa");
const {claimDraftLumis28QA, readDraftLumis28QA} = require("./aiDraftLumis28");
const {enabled: providerContractEnabled} = require("./aiProviderContract28");
const {draftRef, archiveDraft} = require("./aiDraftStorage28");

const lifetimeMs = 24 * 60 * 60 * 1000;
const maxTurns = 12;
const fixedSupport =
  "Siento que estés pasando por un momento tan difícil. Si estás en " +
  "peligro inmediato, contacta a los servicios de emergencia de tu " +
  "localidad o acude al centro de salud más cercano. Si puedes, pide " +
  "a alguien de confianza que te acompañe y busca apoyo de un " +
  "profesional de salud. Este chat simulado no es terapia ni un canal " +
  "de emergencias y nadie lo supervisa en tiempo real.";
const fields = {
  resume: ["withBalances"],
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
  if (action === "resume" && data.withBalances !== undefined &&
      typeof data.withBalances !== "boolean") {
    throw new HttpsError("invalid-argument", "Consulta de saldo inválida.");
  }
  const required = action === "resume" ? [] : fields[action];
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

async function checkTurn(access, data, support = false) {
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
  if (!support && row.turns.length >= maxTurns) {
    throw new HttpsError("resource-exhausted", "Borrador completo.");
  }
  return {snapshot, row, now};
}

async function appendTurn(app, request, data,
    {waitForResponse, beforeFixture, providerTransport, providerTimeoutMs,
      openAiTransport}) {
  const openAiEnabled =
    process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA === "true";
  const support = (openAiEnabled ||
    process.env.ENABLE_AI_DRAFT_CRISIS_28_QA === "true") &&
    Boolean(getCrisisResult(data.text));
  const preflight = await withAiContextAuthority28QA(
      app, request, data.therapyId, async (access) => {
        requireQa(app);
        const turn = await checkTurn(access, data, support);
        const alertRevision = support && !turn.receipt ?
          await readCrisisAlertRevision28(access) : null;
        return {...turn, alertRevision};
      },
  );
  const prepareAlert = (access) => prepareCrisisNotification28QA(
      access, data.draftId, preflight.alertRevision,
  );
  const fixedResponse = (withNotice) => withAiContextAuthority28QA(
      app, request, data.therapyId, async (access) => {
        requireQa(app);
        await checkTurn(access, data, true);
        if (withNotice) (await prepareAlert(access))?.();
        return {state: "support", message: fixedSupport};
      },
  );
  const fallback = async () => {
    try {
      return await fixedResponse(true);
    } catch {
      // A failed notice write must never delay the fixed support response.
      return fixedResponse(false);
    }
  };
  if (preflight.receipt) return {state: "saved", ...preflight.receipt};
  if (support && (!localCrisisLumisEnabled() ||
      preflight.row.turns.length >= maxTurns)) return fallback();
  const handle = await prepareAiConsumption28QA(app, request, data.therapyId);
  const metered = process.env.ENABLE_AI_DRAFT_LUMIS_28_QA === "true";
  const openAi = !support && openAiEnabled ?
    prepareOpenAi28Qa(openAiTransport, data.text) : null;
  const useProviderContract = !openAi && providerContractEnabled() && !support;
  if ((useProviderContract || openAi) && !metered) {
    throw new HttpsError("failed-precondition", "Reserva de QA requerida.");
  }
  let usage;
  if (metered) {
    try {
      usage = await claimDraftLumis28QA(
          app, request.auth.uid, data, support ? fixedSupport : undefined,
          openAi,
      );
    } catch (error) {
      if (!support) throw error;
      return fallback();
    }
    if (!usage) return support ? fallback() : {state: "discarded"};
  }
  try {
    if (usage) await beforeFixture?.();
    const result = await consumeAiContext28QA(app, request, handle, {
      waitForResponse, prompt: data.text, onFixtureUse: usage?.record,
      fixtureReply: support ? fixedSupport : undefined,
      ...(openAi ? {openAi: {...openAi, onDispatch: usage.dispatched,
        onUsage: usage.recordUsage}} : {}),
      ...(useProviderContract ? {providerContract: {
        limits: usage.limits, onDispatch: usage.dispatched,
        onUsage: usage.recordUsage, transport: providerTransport,
        timeoutMs: providerTimeoutMs,
      }} : {}),
      beforeContext: async (access) => {
        requireQa(app);
        await checkTurn(access, data);
      },
      commit: async (access, answer) => {
        requireQa(app);
        const turn = await checkTurn(access, data);
        if (turn.receipt) return usage ? null : turn.receipt;
        const stageAlert = support ? await prepareAlert(access) : null;
        if (usage && (await usage.accept(access.tx)).status !== "settled") {
          return null;
        }
        stageAlert?.();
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
    if (result.status === "accepted") {
      return {state: "saved", ...result.receipt};
    }
  } catch (error) {
    if (!usage) throw error;
  }
  if (!support) {
    if (usage) await usage.discard();
  } else {
    try {
      if (usage) await usage.discard();
    } catch {
      // Any existing hold remains with the QA reconciliation process.
    }
    try {
      return await fixedResponse(false);
    } catch {
      // A lost link or revoked context still prevents a late response.
    }
  }
  return {state: "discarded"};
}

async function manageAiDraft28(request, app = getApp(),
    hooks = {}) {
  requireQa(app);
  if (!request.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const data = input(request.data);
  await requireActiveAuth(app, request.auth.uid);
  if (data.action === "append") {
    return appendTurn(app, request, data, hooks);
  }
  return withAiContextAuthority28QA(
      app, request, data.therapyId, async (access) => {
        requireQa(app);
        const snap = await access.tx.get(draftRef(access.db, data.therapyId));
        const now = Timestamp.now();
        let balances;
        if (data.action === "resume" && data.withBalances === true) {
          const row = snap.data();
          const draftId = row?.state === "active" &&
            !inactiveReason(row, access, now) ? row.id : null;
          balances = await readDraftLumis28QA(access, draftId);
        }
        const result = openDraft(access, snap, data, now);
        if (balances?.crisis) balances.supportMessage = fixedSupport;
        return balances ? {...result, balances} : result;
      },
  );
}

module.exports = {localAiDraft28Enabled, manageAiDraft28, inactiveReason};
