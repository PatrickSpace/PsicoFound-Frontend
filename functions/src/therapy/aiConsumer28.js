const {createHash} = require("node:crypto");
const {getAuth} = require("firebase-admin/auth");
const {HttpsError} = require("firebase-functions/v2/https");
const {
  localAiContext28Enabled, prepareAiContext28QA, projectAiContextForUse28QA,
} = require("./aiContext28");
const {runFixtureProvider} = require("./aiProviderContract28");

// Opaque one-use handles contain no input or result. Never sent to a client.
const pending = new WeakMap();

function requireEmulatorConsumer() {
  if (process.env.ENABLE_AI_CONSUMER_28_QA !== "true" ||
      process.env.ENABLE_AI_REAL_PROVIDER_28 === "true" ||
      !localAiContext28Enabled()) {
    throw new HttpsError(
        "failed-precondition", "Consumidor IA solo en QA local.",
    );
  }
}

async function requireActiveAuth(app, uid) {
  const user = await getAuth(app).getUser(uid).catch(() => null);
  if (user?.disabled !== false || user.emailVerified !== true) {
    throw new HttpsError("permission-denied", "Solicitud IA no disponible.");
  }
  return user.customClaims;
}

function contextDigest(context, sourceVersion) {
  return createHash("sha256")
      .update(JSON.stringify([context, sourceVersion])).digest("hex");
}

// Pure by construction: a Firestore transaction may retry this calculation.
function fakeAnswer(context, sourceVersion, prompt) {
  const hasContext = context.diary.length || context.goals.length ||
    context.survey || context.orientation;
  const label = prompt?.endsWith("?") ? "Pregunta" : "Respuesta";
  const contextLabel = hasContext ?
    "con contexto autorizado." : "sin contexto adicional.";
  return {digest: contextDigest(context, sourceVersion),
    answer: `${label} ficticia ${contextLabel}`};
}

async function prepareAiConsumption28QA(app, request, therapyId) {
  requireEmulatorConsumer();
  const ticket = await prepareAiContext28QA(app, request, therapyId);
  await requireActiveAuth(app, ticket.uid);
  const handle = Object.freeze({});
  pending.set(handle, {app, ticket});
  return handle;
}

async function consumeAiContext28QA(app, request, handle,
    {waitForResponse = () => {}, beforeContext, onFixtureUse, commit,
      prompt, fixtureReply, providerContract, openAi} = {}) {
  requireEmulatorConsumer();
  const operation = pending.get(handle);
  if (!operation || operation.app !== app ||
      operation.ticket.uid !== request.auth?.uid) {
    throw new HttpsError("permission-denied", "Solicitud IA no disponible.");
  }
  pending.delete(handle);

  await requireActiveAuth(app, operation.ticket.uid);
  let candidate = await projectAiContextForUse28QA(
      app, request, operation.ticket, (context, sourceVersion) => {
        requireEmulatorConsumer();
        if (providerContract || openAi) {
          return {digest: contextDigest(context, sourceVersion), context};
        }
        return fixtureReply ? {
          digest: contextDigest(context, sourceVersion), answer: fixtureReply,
        } : fakeAnswer(context, sourceVersion, prompt);
      }, {beforeContext},
  );
  if (openAi) {
    const inputCount = await openAi.count(openAi.onDispatch);
    await requireActiveAuth(app, operation.ticket.uid);
    const currentDigest = await projectAiContextForUse28QA(
        app, request, operation.ticket, contextDigest, {beforeContext},
    );
    if (candidate.digest !== currentDigest) return {status: "discarded"};
    const result = await openAi.send(openAi.onDispatch, inputCount);
    openAi.onUsage(result.usage, result.receiptId);
    if (!result.answer) return {status: "discarded"};
    candidate = {digest: candidate.digest, answer: result.answer};
  } else if (providerContract) {
    const result = await runFixtureProvider({context: candidate.context,
      prompt, ...providerContract});
    providerContract.onUsage(result.usage);
    candidate = {digest: candidate.digest, answer: result.answer};
  } else {
    onFixtureUse?.(candidate.answer);
  }
  try {
    await waitForResponse();
    requireEmulatorConsumer();
    await requireActiveAuth(app, operation.ticket.uid);
    return await projectAiContextForUse28QA(
        app, request, operation.ticket, contextDigest, {
          afterContext: async (access, digest) => {
            requireEmulatorConsumer();
            if (candidate.digest !== digest) return {status: "discarded"};
            if (commit) {
              const receipt = await commit(access, candidate.answer);
              return receipt === null ? {status: "discarded"} :
                {status: "accepted", receipt};
            }
            return {status: "accepted", answer: candidate.answer};
          },
        },
    );
  } catch {
    // Discarded results never leak the response, context, digest or reason.
  }
  return {status: "discarded"};
}

module.exports = {
  prepareAiConsumption28QA, consumeAiContext28QA, requireActiveAuth,
};
