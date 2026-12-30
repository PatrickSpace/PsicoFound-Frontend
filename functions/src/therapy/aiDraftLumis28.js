const {createHash} = require("node:crypto");
const {getFirestore} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {localLumisEnabled, validId} = require("../lumis/sessionBudget");
const {
  reserveLumisUsage, claimLumisUsage, recoverLumisUsage,
  settleLumisUsageInTransaction, CRISIS_BUDGET, validPoolConfiguration,
  localCrisisLumisEnabled,
} = require("../lumis/usageLedger");

const {projectBalance} = require("../lumis/patientBalance");

const provider = "fixture-v1";
const cachedPrefix = 64;
const maxOutputTokens = 96;

function unavailable() {
  return new HttpsError("failed-precondition",
      "No hay una recarga de Lumis disponible para esta terapia.",
      {reason: "lumis_no_grant"});
}

async function claimDraftLumis28QA(app, uid, data, fixtureReply, openAi) {
  if (!localLumisEnabled() ||
      app.options.projectId !== process.env.GCLOUD_PROJECT) throw unavailable();
  const {therapyId, draftId, version} = data;
  const crisis = typeof fixtureReply === "string";
  const outputLimit = openAi?.limits.maxOutputTokens ?? (crisis ?
    Buffer.byteLength(fixtureReply) : maxOutputTokens);
  const operationId = createHash("sha256").update(JSON.stringify([
    "draft-lumis-28-v1", uid, therapyId, draftId, version,
    crisis ? "crisis" : data.operationId,
  ])).digest("hex");
  const db = getFirestore(app);
  const prior = await db.doc(`lumis_usage_qa/${operationId}`).get();
  const sessionId = crisis ? draftId : prior.exists ? prior.get("sessionId") :
    (await db.doc(`therapy_lumis_qa/${therapyId}`).get()).get("sessionId");
  if (!validId(sessionId)) throw unavailable();
  const scope = {uid, therapyId, sessionId, operationId, crisis};
  if (prior.exists) {
    await recoverLumisUsage(app, scope);
    return null;
  }

  // Synthetic units only: a cached prefix, four context-presence flags,
  // and bytes of the prompt. The local adapter has a bounded response.
  const inputTokens = openAi?.limits.inputTokens ??
    (cachedPrefix + 4 + Buffer.byteLength(data.text));
  const estimate = {input: inputTokens, cachedInput: 0,
    output: outputLimit, reasoning: outputLimit};
  const reserved = await reserveLumisUsage(
      app, scope, estimate, Date.now(), openAi?.policy);
  if (reserved.status === "insufficient") {
    throw new HttpsError("resource-exhausted",
        "No quedan suficientes Lumis en esta terapia.",
        {reason: "lumis_insufficient"});
  }
  if (reserved.status === "unavailable") throw unavailable();
  if (!reserved.created) return null;
  const adapter = openAi ? "openai-28-qa" : provider;
  const claim = await claimLumisUsage(app, scope, {
    provider: adapter, inputTokens, maxOutputTokens: outputLimit,
  });
  if (!claim.claimed) throw unavailable();

  let usage;
  let uncertain = false;
  const evidence = {provider: adapter, operationId, receiptId: operationId};
  const settlement = () => usage ? {outcome: "completed", usage, evidence} :
    {outcome: "failed", evidence};

  return {
    limits: {inputTokens: claim.inputTokens,
      maxOutputTokens: claim.maxOutputTokens},
    dispatched() {
      uncertain = true;
    },
    recordUsage(value, receiptId) {
      if (receiptId) evidence.receiptId = receiptId;
      usage = value;
      uncertain = false;
    },
    record(answer) {
      const output = Buffer.byteLength(answer);
      if (output > claim.maxOutputTokens) {
        throw new Error("Respuesta de prueba fuera del límite Lumis.");
      }
      usage = {input: claim.inputTokens, cachedInput: cachedPrefix,
        output, reasoning: 0};
    },
    accept: (tx) =>
      settleLumisUsageInTransaction(app, tx, scope, settlement()),
    // A discarded result can report known usage without charging the patient.
    // An unknown post-dispatch outcome keeps its hold for reconciliation.
    discard: () => uncertain ? Promise.resolve() : db.runTransaction((tx) =>
      settleLumisUsageInTransaction(app, tx, scope, settlement(), {
        chargePatient: !usage,
      })),
  };
}

// Call only inside the transaction that verifies the current draft and consent.
async function readDraftLumis28QA({db, tx, ctx}, draftId) {
  if (process.env.ENABLE_AI_DRAFT_BALANCE_28_QA !== "true" ||
      process.env.ENABLE_AI_DRAFT_LUMIS_28_QA !== "true" ||
      !localLumisEnabled() || db.projectId !== process.env.GCLOUD_PROJECT) {
    return null;
  }
  const balance = db.doc(`therapy_lumis_qa/${ctx.therapyId}`);
  const showCrisis = localCrisisLumisEnabled();
  const refs = [balance];
  if (showCrisis && draftId) {
    refs.push(balance.collection("crisis").doc(draftId));
  }
  const [regular, reserve] = await tx.getAll(...refs);
  const limits = {regular: projectBalance(regular.data())};
  if (showCrisis) {
    const {status, lumis} = projectBalance(reserve?.data(), {
      maxLumis: CRISIS_BUDGET.lumis,
      validConfiguration: (value) => validPoolConfiguration(value, true),
    });
    limits.crisis = {status, maxLumis: CRISIS_BUDGET.lumis,
      ...(status === "available" ? {lumis} : {})};
  }
  return limits;
}

module.exports = {claimDraftLumis28QA, readDraftLumis28QA};
