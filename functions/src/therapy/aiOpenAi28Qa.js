const {quoteCeiling, validateTariff} = require("../lumis/realTariff28Qa");

const endpoint = "https://api.openai.com/v1/responses";
const instructions = "Ofrece una reflexión breve y empática en español. " +
  "No diagnostiques, prescribas ni indiques tratamientos. " +
  "Invita a hablar con una persona de confianza o un profesional.";

function prepareOpenAi28Qa(config, prompt) {
  if (process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA !== "true" ||
      process.env.FUNCTIONS_EMULATOR !== "true" ||
      typeof config?.fetch !== "function") {
    throw new Error("Transporte OpenAI QA no disponible.");
  }
  if (typeof prompt !== "string" || !prompt.trim() ||
      prompt.length > 1200) {
    throw new TypeError("Entrada de QA inválida.");
  }
  const validated = validateTariff(config.policy);
  if (validated.countCostStatus !== "approved_fixed" ||
      !Number.isSafeInteger(validated.countCostPenMicros) ||
      validated.countCostPenMicros < 0 ||
      typeof validated.countCostReference !== "string" ||
      !validated.countCostReference.trim()) {
    throw new Error("Coste de conteo no validado.");
  }
  const keys = ["status", "provider", "version", "model", "allowedModels",
    "source", "fxSource", "taxReference", "validFromMs", "validUntilMs",
    "fxMicroPenPerUsd", "taxPpm", "inputNanoUsd", "cachedInputNanoUsd",
    "outputNanoUsd", "countCostStatus", "countCostPenMicros",
    "countCostReference"];
  const policy = structuredClone(Object.fromEntries(keys.map(
      (key) => [key, validated[key]],
  )));
  // QA envelope margin. Production requires a verified tokenizer and limit.
  const body = {model: policy.model, instructions, input: prompt,
    max_output_tokens: 96, truncation: "disabled", store: false,
    reasoning: {effort: "low"}};
  const envelopeSize = Buffer.byteLength(JSON.stringify(body)) + 256;
  const limits = {inputTokens: 2000,
    maxOutputTokens: body.max_output_tokens};
  if (envelopeSize > 2000) {
    throw new RangeError("La entrada supera el límite de QA.");
  }
  quoteCeiling(policy, limits, Date.now());
  const countBody = {model: body.model, instructions: body.instructions,
    input: body.input};
  return {policy, limits, async count(onDispatch) {
    onDispatch();
    const response = await config.fetch(endpoint + "/input_tokens", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(countBody),
    });
    if (!response.ok) throw new Error("Conteo no disponible.");
    const result = await response.json();
    if (!Number.isSafeInteger(result?.input_tokens) ||
        result.input_tokens < 1 || result.input_tokens > limits.inputTokens) {
      throw new Error("Conteo fuera de límite.");
    }
    return result.input_tokens;
  }, async send(onDispatch, inputCount) {
    const signal = AbortSignal.timeout(5000);
    onDispatch();
    const response = await config.fetch(endpoint, {
      method: "POST", redirect: "error", signal,
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error("Resultado de facturación desconocido.");
    const result = await response.json();
    const usage = result?.usage;
    const counts = {input: usage?.input_tokens,
      cachedInput: usage?.input_tokens_details?.cached_tokens,
      output: usage?.output_tokens,
      reasoning: usage?.output_tokens_details?.reasoning_tokens};
    const valid = Number.isSafeInteger(usage?.total_tokens) &&
      usage.total_tokens === counts.input + counts.output &&
      Object.values(counts).every(
          (n) => Number.isSafeInteger(n) && n >= 0);
    if (!valid || result.model !== policy.model ||
        counts.cachedInput > counts.input || counts.reasoning > counts.output ||
        result.usage.input_tokens_details.cache_write_tokens > 0 ||
        !/^resp_[A-Za-z0-9_-]{1,120}$/.test(result.id || "")) {
      throw new Error("Uso de OpenAI no conciliable.");
    }
    const answer = (Array.isArray(result.output) ? result.output : [])
        .filter((item) => item.type === "message" && item.role === "assistant")
        .flatMap((item) => Array.isArray(item.content) ? item.content : [])
        .filter((part) => part.type === "output_text" &&
          typeof part.text === "string")
        .map((part) => part.text).join("").trim();
    const usable = counts.input === inputCount &&
      result.status === "completed" && answer.length <= 1500 &&
      counts.input <= limits.inputTokens &&
      counts.output <= limits.maxOutputTokens;
    return {answer: usable ? answer : "", usage: counts, receiptId: result.id};
  }};
}

module.exports = {prepareOpenAi28Qa};
