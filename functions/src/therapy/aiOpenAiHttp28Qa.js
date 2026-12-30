const {getApp} = require("firebase-admin/app");
const {manageAiDraft28} = require("./aiDraft28");

const destinations = new Set([
  "https://api.openai.com/v1/responses",
  "https://api.openai.com/v1/responses/input_tokens",
]);

function createAuthorizedFetch({getSecret, fetchImpl}) {
  return async (url, options) => {
    if (!destinations.has(url) || options?.method !== "POST" ||
          options.redirect !== "error" || !options.signal ||
          typeof fetchImpl !== "function") {
      throw new Error("Transporte no disponible.");
    }
    let key;
    try {
      key = getSecret();
    } catch {
      throw new Error("Credencial de proveedor no disponible.");
    }
    if (typeof key !== "string" || !key.trim() || /[\r\n]/.test(key)) {
      throw new Error("Credencial de proveedor no disponible.");
    }
    try {
      return await fetchImpl(url, {...options, redirect: "error",
        headers: {"Content-Type": "application/json",
          "Authorization": `Bearer ${key}`}});
    } catch {
      throw new Error("Resultado de proveedor no disponible.");
    }
  };
}

// Dependencies are created server-side. The secret is read only at dispatch.
function createDiaryHandler({getSecret, fetchImpl = globalThis.fetch}) {
  return async (request) => {
    if (process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA !== "true") {
      return manageAiDraft28(request);
    }
    let policy;
    try {
      policy = JSON.parse(process.env.OPENAI_DIARY_TARIFF_28_QA_JSON || "null");
    } catch {
      throw new Error("Configuración de proveedor no disponible.");
    }
    const transport = {policy, fetch: createAuthorizedFetch({
      getSecret, fetchImpl,
    })};
    return manageAiDraft28(request, getApp(), {openAiTransport: transport});
  };
}
module.exports = {createDiaryHandler, createAuthorizedFetch};
