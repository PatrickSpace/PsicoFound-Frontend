const {initializeApp, deleteApp} = require("firebase-admin/app");
const {setTimeout: delay} = require("node:timers/promises");
const {
  localInbox30Enabled, runNotificationSchedule30QA,
} = require("../src/notifications/inbox30");

async function main() {
  if (!localInbox30Enabled() ||
      process.env.ENABLE_NOTIFICATION_CENTER_30_SCHEDULE_QA !== "true") {
    throw new Error("Se requieren flags y emuladores QA locales.");
  }
  const app = initializeApp({projectId: "demo-lurems-followup"});
  const wait = new AbortController();
  const stop = () => wait.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    while (!wait.signal.aborted) {
      const summary = await runNotificationSchedule30QA(app);
      console.log(JSON.stringify(summary));
      if (process.argv.includes("--once")) break;
      try {
        await delay(60_000, undefined, {signal: wait.signal});
      } catch (error) {
        if (error.name !== "AbortError") throw error;
      }
    }
  } finally {
    await deleteApp(app);
  }
}

main().catch(() => {
  console.error("La ejecución QA no pudo continuar.");
  process.exitCode = 1;
});
