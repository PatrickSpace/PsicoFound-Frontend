/* eslint-disable max-len */
const fallback = (status, code) => ({status, code});
const requestTimeoutMs = 10_000;

function createResendTransport(apiKey, sendRequest = fetch) {
  return async (key, payload) => {
    try {
      const response = await sendRequest("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
      if (response.status === 429) {
        const seconds = Number(response.headers.get("Retry-After"));
        return {status: "transient", code: "http_429",
          retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0};
      }
      if (response.status === 409) {
        const body = await response.json();
        return body.name === "concurrent_idempotent_requests" ?
          fallback("transient", "concurrent_request") :
          fallback("permanent", "idempotency_conflict");
      }
      if (response.status === 408 || response.status === 425 || response.status >= 500) {
        return fallback("uncertain", `http_${response.status}`);
      }
      if (!response.ok) return fallback("permanent", `http_${response.status}`);
      const {id} = await response.json();
      return typeof id === "string" && id.length > 0 ?
        {status: "accepted", providerId: id} : fallback("uncertain", "missing_reference");
    } catch {
      return fallback("uncertain", "transport_response_lost");
    }
  };
}

function createFakeTransport(outcomes = []) {
  const calls = [];
  const accepted = new Map();
  async function send(key, payload) {
    calls.push({key, payload});
    const body = JSON.stringify(payload);
    if (accepted.has(key)) {
      const prior = accepted.get(key);
      return prior.body === body ? prior.result : fallback("permanent", "idempotency_conflict");
    }
    const next = outcomes.shift() || "accepted";
    if (next === "transient" || next === "permanent") return fallback(next, `fake_${next}`);
    const result = {status: "accepted", providerId: `fake-${key}`};
    accepted.set(key, {body, result});
    return next === "timeout" ? fallback("uncertain", "transport_response_lost") : result;
  }
  return {send, calls, accepted};
}

module.exports = {createResendTransport, createFakeTransport, requestTimeoutMs};
