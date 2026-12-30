const {HttpsError} = require("firebase-functions/v2/https");

// Production wiring remains fail-closed until the diary's real authorization,
// pricing and reconciliation contracts are connected and verified.
async function manageEmotionalDiaryAi() {
  if (process.env.ENABLE_EMOTIONAL_DIARY_AI !== "true") {
    throw new HttpsError(
        "failed-precondition", "La función no está disponible.",
        {reason: "diary_ai_disabled"});
  }
  throw new HttpsError("failed-precondition", "La función no está disponible.",
      {reason: "diary_ai_not_configured"});
}
module.exports = {manageEmotionalDiaryAi};
