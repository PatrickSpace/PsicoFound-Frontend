const {usageCost, SYNTHETIC_TARIFF_V1} = require("../lumis/usageCost");
const {localAiContext28Enabled} = require("./aiContext28");

// This adapter is deliberately restricted to a local synthetic transport.
function enabled() {
  return process.env.ENABLE_AI_PROVIDER_CONTRACT_28_QA === "true" &&
    process.env.ENABLE_AI_REAL_PROVIDER_28 !== "true" &&
    localAiContext28Enabled();
}

function minimalContext(context) {
  return {diary: context.diary.map(({emotions}) => ({emotions}))};
}

function fixtureTransport({prompt, limits}) {
  const answer = prompt.endsWith("?") ?
    "Pregunta ficticia con contexto autorizado." :
    "Respuesta ficticia con contexto autorizado.";
  return {answer, usage: {input: limits.inputTokens, cachedInput: 64,
    output: Buffer.byteLength(answer), reasoning: 0}};
}

async function runFixtureProvider({context, prompt, limits, transport,
  onDispatch, timeoutMs = 5000}) {
  if (!enabled() || typeof prompt !== "string" ||
      !Number.isSafeInteger(limits?.inputTokens) ||
      !Number.isSafeInteger(limits?.maxOutputTokens) ||
      limits.inputTokens < 64 || limits.maxOutputTokens <= 0 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5000) {
    throw new Error("Adaptador de QA no disponible.");
  }
  const send = transport || fixtureTransport;
  let timer;
  try {
    onDispatch();
    const response = await Promise.race([
      Promise.resolve().then(() => send({context: minimalContext(context),
        prompt, limits: {...limits}})),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Tiempo de QA agotado.")),
            timeoutMs);
      }),
    ]);
    if (!response ||
        Object.keys(response).sort().join(",") !== "answer,usage" ||
        typeof response.answer !== "string" || !response.answer.trim() ||
        Buffer.byteLength(response.answer) > limits.maxOutputTokens ||
        !response.usage || Object.keys(response.usage).sort().join(",") !==
          "cachedInput,input,output,reasoning") {
      throw new Error("Respuesta de QA inválida.");
    }
    const {usage} = usageCost(response.usage, SYNTHETIC_TARIFF_V1);
    if (usage.input < 1 || usage.output < 1 ||
        usage.input > limits.inputTokens ||
        usage.output > limits.maxOutputTokens) {
      throw new Error("Uso de QA fuera de reserva.");
    }
    return {answer: response.answer, usage};
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {enabled, runFixtureProvider};
