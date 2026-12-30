const {test} = require("node:test");
const assert = require("node:assert/strict");
const {manageEmotionalDiaryAi} = require("./emotionalDiaryAi");

test("diary AI rejects both disabled and unconfigured activation", async () => {
  const previous = process.env.ENABLE_EMOTIONAL_DIARY_AI;
  try {
    delete process.env.ENABLE_EMOTIONAL_DIARY_AI;
    await assert.rejects(manageEmotionalDiaryAi(), (error) =>
      error.code === "failed-precondition" &&
      error.details.reason === "diary_ai_disabled");
    process.env.ENABLE_EMOTIONAL_DIARY_AI = "true";
    await assert.rejects(manageEmotionalDiaryAi(), (error) =>
      error.code === "failed-precondition" &&
      error.details.reason === "diary_ai_not_configured");
  } finally {
    if (previous === undefined) delete process.env.ENABLE_EMOTIONAL_DIARY_AI;
    else process.env.ENABLE_EMOTIONAL_DIARY_AI = previous;
  }
});
