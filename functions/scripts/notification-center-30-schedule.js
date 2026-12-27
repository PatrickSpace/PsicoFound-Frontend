const {
  localInbox30Enabled, localDiaryReminders28Enabled,
  runNotificationSchedule30QA,
} = require("../src/notifications/inbox30");
const {runLocalQa, reportQaFailure} = require("./run-local-qa");

runLocalQa(() => localInbox30Enabled() &&
  process.env.ENABLE_NOTIFICATION_CENTER_30_SCHEDULE_QA === "true" &&
  (!localDiaryReminders28Enabled() || process.argv.includes("--once")),
runNotificationSchedule30QA).catch(reportQaFailure);
