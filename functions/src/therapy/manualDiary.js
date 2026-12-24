const {HttpsError} = require("firebase-functions/v2/https");
const {privacyEnabled} = require("../accounts/privacy17Gate");

const diaryCollection = "therapy_diary_entries";

async function manualDiaryEnabled(db, reader) {
  return process.env.ENABLE_DIARY_28_QA === "true" &&
    await privacyEnabled(db, reader);
}

function invalid() {
  return new HttpsError("invalid-argument", "Revisa los datos del diario.");
}

function scale(value) {
  if (!Number.isInteger(value) || value < 1 || value > 10) throw invalid();
  return value;
}

function validText(value, max) {
  if (typeof value !== "string" || value.length > max) throw invalid();
  return value.trim();
}

function manualDiaryPayload(data) {
  const allowed = new Set([
    "mode", "terapiaId", "requestId", "emotions", "energy", "sleepQuality",
    "note", "tags",
  ]);
  if (Object.keys(data).some((key) => !allowed.has(key)) ||
      !Array.isArray(data.emotions) || !data.emotions.length ||
      data.emotions.length > 12) throw invalid();

  const emotions = data.emotions.map((item) => {
    if (!item || Object.keys(item).length !== 2) throw invalid();
    const mood = validText(item.mood, 80);
    if (!mood) throw invalid();
    return {mood, intensity: scale(item.intensity)};
  });
  if (new Set(emotions.map((item) => item.mood.toLowerCase())).size !==
      emotions.length) throw invalid();

  const tags = data.tags ?? [];
  if (!Array.isArray(tags) || tags.length > 12) throw invalid();
  return {
    emotions, note: validText(data.note ?? "", 2000),
    tags: [...new Set(tags.map((tag) => validText(tag, 60)).filter(Boolean))],
    ...(data.energy === undefined ? {} : {energy: scale(data.energy)}),
    ...(data.sleepQuality === undefined ? {} :
      {sleepQuality: scale(data.sleepQuality)}),
  };
}

module.exports = {diaryCollection, manualDiaryEnabled, manualDiaryPayload};
