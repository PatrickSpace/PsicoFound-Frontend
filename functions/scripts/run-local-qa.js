const {initializeApp, deleteApp} = require("firebase-admin/app");
const {setTimeout: delay} = require("node:timers/promises");

async function runLocalQa(enabled, tick, {intervalMs = 60_000} = {}) {
  if (!enabled()) {
    throw new Error("Se requieren flags y emuladores QA locales.");
  }
  const app = initializeApp({projectId: "demo-lurems-followup"});
  const wait = new AbortController();
  const stop = () => wait.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    while (!wait.signal.aborted) {
      console.log(JSON.stringify(await tick(app)));
      if (process.argv.includes("--once")) break;
      try {
        await delay(intervalMs, undefined, {signal: wait.signal});
      } catch (error) {
        if (error.name !== "AbortError") throw error;
      }
    }
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await deleteApp(app);
  }
}

function reportQaFailure() {
  console.error("La ejecución QA no pudo continuar.");
  process.exitCode = 1;
}

module.exports = {runLocalQa, reportQaFailure};
