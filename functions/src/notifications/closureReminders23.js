const {localClosure23Enabled} = require("../appointments/closure23Gate");

const SCHEDULE_COLLECTION = "notification_center_30_schedule_qa";
const CLOSURE_MILESTONES_MS = [0, 24 * 3_600_000, 42 * 3_600_000];

function closureReminders23Enabled() {
  return localClosure23Enabled() &&
    process.env.ENABLE_APPOINTMENT_CLOSURE_REMINDERS_23_QA === "true" &&
    process.env.ENABLE_NOTIFICATION_CENTER_30_QA === "true" &&
    process.env.ENABLE_NOTIFICATION_CENTER_30_SCHEDULE_QA === "true" &&
    process.env.ENABLE_NOTIFICATION_CENTER_30_URGENT_EMAIL_QA === "true";
}

function closureReminderRef(db, appointmentId) {
  return db.collection(SCHEDULE_COLLECTION).doc(`closure-23-${appointmentId}`);
}

function queueClosureReminder23(tx, db, appointmentId, row) {
  if (!closureReminders23Enabled() || row.state !== "pending_confirmation") {
    return;
  }
  tx.create(closureReminderRef(db, appointmentId), {
    kind: "closure23", appointmentId, closedAtMs: row.closedAtMs,
    step: 0, closureDueAtMs: row.closedAtMs, infrastructureErrors: 0,
  });
}

module.exports = {SCHEDULE_COLLECTION, CLOSURE_MILESTONES_MS,
  closureReminders23Enabled, closureReminderRef, queueClosureReminder23};
