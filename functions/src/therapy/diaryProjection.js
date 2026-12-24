const {manualDiaryEnabled} = require("./manualDiary");

const shareableFields = [
  "emotions", "note", "energy", "sleepQuality", "tags",
];

async function evolutionEnabled(db, tx) {
  return process.env.ENABLE_DIARY_EVOLUTION_QA === "true" &&
    await manualDiaryEnabled(db, tx);
}

function validDiaryShare(fields) {
  return Array.isArray(fields) && fields.length <= shareableFields.length &&
    new Set(fields).size === fields.length &&
    fields.every((field) => shareableFields.includes(field));
}

function projectDiary(entry, therapy, {manual, evolution}) {
  if (entry.archived === true || entry.pacienteUid !== therapy.pacienteUid ||
      entry.terapeutaId !== therapy.terapeutaId ||
      entry.terapiaId !== therapy.id) return null;

  const selected = manual && Object.hasOwn(entry, "sharedDiaryFields") ?
    entry.sharedDiaryFields : manual && evolution ? [] : shareableFields;
  if (!validDiaryShare(selected) || !selected.length) return null;

  const result = {
    terapiaId: therapy.id, createdAt: entry.createdAt,
    updatedAt: entry.updatedAt, version: entry.version || 1,
  };
  for (const field of selected) {
    if (entry[field] !== undefined) {
      result[field] = field === "emotions" && Array.isArray(entry.emotions) ?
        entry.emotions.map(({mood, intensity}) => ({mood, intensity})) :
        entry[field];
    }
  }
  if (!manual && selected.includes("emotions")) {
    result.mood = entry.mood;
    result.intensity = entry.intensity;
  }
  const hasSharedContent = result.emotions?.length || result.mood ||
    result.note?.trim() || result.tags?.length ||
    Number.isFinite(result.energy) || Number.isFinite(result.sleepQuality);
  return hasSharedContent ? result : null;
}

module.exports = {evolutionEnabled, validDiaryShare, projectDiary};
