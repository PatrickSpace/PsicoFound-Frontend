const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createDiaryHandler} = require("./aiOpenAiHttp28Qa");

test("disabled requests never read key or fetch", async () => {
  const flag = process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA;
  let keyReads = 0;
  let calls = 0;
  const handler = createDiaryHandler({getSecret: () => {
    keyReads++;
    return "synthetic-key";
  }, fetchImpl: () => {
    calls++;
  }});
  try {
    process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA = "false";
    await assert.rejects(handler({}));
    assert.equal(keyReads, 0);
    assert.equal(calls, 0);
  } finally {
    if (flag === undefined) delete process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA;
    else process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA = flag;
  }
});

test("authenticated fetch rejects absent keys and other hosts", async () => {
  const {createAuthorizedFetch} = require("./aiOpenAiHttp28Qa");
  let calls = 0;
  let reads = 0;
  const empty = createAuthorizedFetch({getSecret: () => {
    reads++;
    return "";
  }, fetchImpl: () => {
    calls++;
  }});
  const options = {method: "POST", redirect: "error",
    signal: AbortSignal.timeout(500)};
  await assert.rejects(empty("https://example.test/", options));
  assert.equal(reads, 0);
  await assert.rejects(empty("https://api.openai.com/v1/responses", options));
  assert.equal(reads, 1);
  assert.equal(calls, 0);
});

test("authenticated fetch sends a synthetic bearer", async () => {
  const {createAuthorizedFetch} = require("./aiOpenAiHttp28Qa");
  const seen = [];
  const send = createAuthorizedFetch({getSecret: () => "synthetic-key",
    fetchImpl: async (url, options) => {
      seen.push({url, options});
      return {ok: true};
    }});
  const options = {method: "POST", redirect: "error",
    signal: AbortSignal.timeout(500), body: "{}"};
  for (const path of ["responses", "responses/input_tokens"]) {
    await send(`https://api.openai.com/v1/${path}`, options);
  }
  assert.equal(seen.length, 2);
  for (const item of seen) {
    assert.equal(item.options.headers.Authorization, "Bearer synthetic-key");
    assert.equal(item.options.redirect, "error");
    assert.ok(item.options.signal);
  }
});

test("transport propagates timeout safely without retry", async () => {
  const {createAuthorizedFetch} = require("./aiOpenAiHttp28Qa");
  let calls = 0;
  const send = createAuthorizedFetch({getSecret: () => "synthetic-key",
    fetchImpl: async (_, options) => {
      calls++;
      await new Promise((resolve, reject) => {
        options.signal.addEventListener("abort",
            () => reject(new Error("timeout")));
      });
    }});
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10);
  try {
    await assert.rejects(send("https://api.openai.com/v1/responses", {
      method: "POST", redirect: "error", signal: controller.signal,
    }), /Resultado de proveedor no disponible/);
    assert.equal(calls, 1);
  } finally {
    clearTimeout(timeout);
  }
});
