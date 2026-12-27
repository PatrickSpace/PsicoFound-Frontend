const PROJECT = "demo-lurems-followup";

function localInbox30Enabled(env = process.env) {
  return env.ENABLE_NOTIFICATION_CENTER_30_QA === "true" &&
    env.FUNCTIONS_EMULATOR === "true" &&
    env.GCLOUD_PROJECT === PROJECT &&
    ["127.0.0.1:8080", "127.0.0.1:8189"]
        .includes(env.FIRESTORE_EMULATOR_HOST) &&
    env.FIREBASE_AUTH_EMULATOR_HOST === "127.0.0.1:9099";
}

function localDiaryReminders28Enabled(env = process.env) {
  return localInbox30Enabled(env) &&
    env.ENABLE_DIARY_REMINDERS_28_QA === "true";
}

module.exports = {PROJECT, localInbox30Enabled, localDiaryReminders28Enabled};
