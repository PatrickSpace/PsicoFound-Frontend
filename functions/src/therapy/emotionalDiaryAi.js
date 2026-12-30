const {HttpsError} = require("firebase-functions/v2/https");
const {localAiDraft28Enabled, manageAiDraft28} = require("./aiDraft28");
const {localLumisEnabled} = require("../lumis/sessionBudget");

// This adapter deliberately uses only the isolated QA core and its synthetic
// provider. A real ledger and provider require separate production approval.
function createEmotionalDiaryAi({runDemo = manageAiDraft28} = {}) {
  return async (request) => {
    if (process.env.ENABLE_EMOTIONAL_DIARY_AI !== "true") {
      throw new HttpsError(
          "failed-precondition", "La función no está disponible.",
          {reason: "diary_ai_disabled"});
    }
    if (!localAiDraft28Enabled() || !localLumisEnabled() ||
        process.env.ENABLE_AI_DRAFT_LUMIS_28_QA !== "true" ||
        process.env.ENABLE_AI_PROVIDER_CONTRACT_28_QA !== "true" ||
        process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA === "true" ||
        process.env.ENABLE_AI_REAL_PROVIDER_28 === "true") {
      throw new HttpsError(
          "failed-precondition", "La función no está disponible.",
          {reason: "diary_ai_not_configured"});
    }
    return runDemo(request);
  };
}
const manageEmotionalDiaryAi = createEmotionalDiaryAi();
module.exports = {manageEmotionalDiaryAi, createEmotionalDiaryAi};
