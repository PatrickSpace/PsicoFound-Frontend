// Synthetic QA rates in nano-PEN per token. These values are fixtures.
const SYNTHETIC_TARIFF_V1 = Object.freeze({
  version: 1,
  currency: "PEN",
  input: 2_000,
  cachedInput: 500,
  output: 8_000,
  reasoning: 9_000,
});

function usageCost(usage, tariff) {
  const {input, cachedInput, output, reasoning} = usage || {};
  const counts = [input, cachedInput, output, reasoning];
  if (!counts.every((count) => Number.isSafeInteger(count) && count >= 0) ||
      cachedInput > input || reasoning > output) {
    throw new TypeError("Invalid Lumis usage counters.");
  }
  const billable = [
    input - cachedInput, cachedInput, output - reasoning, reasoning,
  ];
  const {input: base, cachedInput: cached, output: normal, reasoning: reason} =
    tariff;
  const rates = [base, cached, normal, reason];
  if (tariff.currency !== "PEN" || !Number.isSafeInteger(tariff.version) ||
      tariff.version <= 0 ||
      !rates.every((rate) => Number.isSafeInteger(rate) && rate >= 0)) {
    throw new TypeError("Invalid Lumis tariff.");
  }
  const nanos = billable.reduce((sum, tokens, i) =>
    sum + BigInt(tokens) * BigInt(rates[i]), 0n);
  const micros = (nanos + 999n) / 1000n;
  if (micros > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("Lumis cost exceeds accounting range.");
  }
  return {
    usage: {input, cachedInput, output, reasoning}, micros: Number(micros),
  };
}

module.exports = {SYNTHETIC_TARIFF_V1, usageCost};
