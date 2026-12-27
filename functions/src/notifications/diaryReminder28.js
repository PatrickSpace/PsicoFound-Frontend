const {createHash} = require("node:crypto");
const {HttpsError} = require("firebase-functions/v2/https");
const {agendaDate, zonedDateTimeToDate} =
  require("../appointments/schedulePolicy.mjs");
const {manualDiaryEnabled} = require("../therapy/manualDiary");
const {SCHEDULE_COLLECTION} = require("./closureReminders23");

const {PROJECT, localDiaryReminders28Enabled} =
  require("./notificationCenter30Gate");

const DAY_MS = 86_400_000;

function diaryReminderRef(db, uid, therapyId) {
  const key = createHash("sha256").update(`${uid}/${therapyId}`).digest("hex");
  return db.collection(SCHEDULE_COLLECTION).doc(`diary28-${key}`);
}

function stopDiaryReminder(tx, db, uid, therapyId) {
  if (localDiaryReminders28Enabled() && db.projectId === PROJECT) {
    tx.delete(diaryReminderRef(db, uid, therapyId));
  }
}

function diarySchedule(data) {
  const {days, time} = data;
  if (!Array.isArray(days) || days.length < 1 || days.length > 7 ||
      days.some((day) => !Number.isInteger(day) || day < 0 || day > 6) ||
      new Set(days).size !== days.length || typeof time !== "string" ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new HttpsError("invalid-argument", "Elige días y una hora de Lima.");
  }
  return {days: [...days].sort((a, b) => a - b), time};
}

function nextDiaryOccurrence(nowMs, {days, time}) {
  const midnight = Date.parse(`${agendaDate(new Date(nowMs))}T00:00:00Z`);
  for (let offset = 0; offset <= 7; offset++) {
    const date = new Date(midnight + offset * DAY_MS);
    if (!days.includes(date.getUTCDay())) continue;
    const localDate = date.toISOString().slice(0, 10);
    const occurrence = zonedDateTimeToDate(localDate, time)?.getTime();
    if (occurrence > nowMs) return occurrence;
  }
  throw new Error("Invalid QA diary schedule.");
}

async function canScheduleDiary(tx, db, uid, therapyId) {
  const therapy = (await tx.get(db.doc(`terapias/${therapyId}`))).data();
  return therapy?.pacienteUid === uid && therapy.estado === "activo" &&
    await manualDiaryEnabled(db, tx);
}

module.exports = {
  diaryReminderRef, diarySchedule, nextDiaryOccurrence, canScheduleDiary,
  stopDiaryReminder,
};
