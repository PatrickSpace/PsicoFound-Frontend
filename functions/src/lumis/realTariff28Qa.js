// This is a local QA calculation only. No price or exchange rate is supplied.
// Rates are nano-USD per token, exchange is micro-PEN per USD and tax is ppm.
const MAX_PEN_MICROS = 2_000_000n;
const MILLION = 1_000_000n;
const NANO = 1_000_000_000n;

function validateTariff(policy) {
  const integer = (value) => Number.isSafeInteger(value) && value >= 0;
  if (!policy || policy.status !== "approved" || policy.provider !== "openai" ||
      typeof policy.version !== "string" || !policy.version.trim() ||
      typeof policy.model !== "string" || !policy.model.trim() ||
      !Array.isArray(policy.allowedModels) ||
      !policy.allowedModels.includes(policy.model) ||
      typeof policy.source !== "string" || !policy.source.startsWith("https://") ||
      typeof policy.fxSource !== "string" || !policy.fxSource.trim() ||
      typeof policy.taxReference !== "string" || !policy.taxReference.trim() ||
      !Number.isSafeInteger(policy.validFromMs) ||
      !Number.isSafeInteger(policy.validUntilMs) ||
      policy.validUntilMs <= policy.validFromMs ||
      !integer(policy.fxMicroPenPerUsd) || policy.fxMicroPenPerUsd === 0 ||
      !integer(policy.taxPpm) || policy.taxPpm > 10_000_000 ||
      ![policy.inputNanoUsd, policy.cachedInputNanoUsd,
        policy.outputNanoUsd].every(integer) ||
      policy.inputNanoUsd === 0 || policy.outputNanoUsd === 0) {
    throw new TypeError("Tarifa de proveedor no disponible.");
  }
  return policy;
}

function quoteCeiling(policy, limits, nowMs) {
  validateTariff(policy);
  if (!Number.isSafeInteger(nowMs) || nowMs < policy.validFromMs ||
      nowMs >= policy.validUntilMs ||
      !Number.isSafeInteger(limits?.inputTokens) || limits.inputTokens < 1 ||
      !Number.isSafeInteger(limits?.maxOutputTokens) ||
      limits.maxOutputTokens < 1) {
    throw new TypeError("Límites de proveedor no disponibles.");
  }
  // Assume all input uses the most expensive input rate and all output,
  // including any reasoning tokens, is billed at the configured output rate.
  const usdNanos = BigInt(limits.inputTokens) * BigInt(Math.max(
      policy.inputNanoUsd, policy.cachedInputNanoUsd)) +
    BigInt(limits.maxOutputTokens) * BigInt(policy.outputNanoUsd);
  const penMicros = convert(policy, usdNanos) +
    BigInt(policy.countCostPenMicros || 0);
  if (penMicros > MAX_PEN_MICROS) {
    throw new RangeError("La reserva supera el presupuesto de la sesión.");
  }
  return Number(penMicros);
}
function convert(policy, usdNanos) {
  const numerator = usdNanos * BigInt(policy.fxMicroPenPerUsd) *
    (MILLION + BigInt(policy.taxPpm));
  const denominator = NANO * MILLION;
  const penMicros = (numerator + denominator - 1n) / denominator;
  if (penMicros > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError();
  return penMicros;
}

function actualCost(policy, usage) {
  const {usageCost, SYNTHETIC_TARIFF_V1} = require("./usageCost");
  const {usage: clean} = usageCost(usage, SYNTHETIC_TARIFF_V1);
  const nanos = BigInt(clean.input - clean.cachedInput) *
    BigInt(policy.inputNanoUsd) + BigInt(clean.cachedInput) *
    BigInt(policy.cachedInputNanoUsd) + BigInt(clean.output) *
    BigInt(policy.outputNanoUsd);
  return {usage: clean, micros: Number(convert(policy, nanos) +
    BigInt(policy.countCostPenMicros || 0))};
}

module.exports = {validateTariff, quoteCeiling, actualCost};
