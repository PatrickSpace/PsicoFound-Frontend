import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { accounts, password, seedFollowup } from "../helpers/followup-fixtures.mjs";
import { httpCall } from "../helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { diaryReminderRef, nextDiaryOccurrence } = require("../../functions/src/notifications/diaryReminder28");
const { runNotificationSchedule30QA } = require("../../functions/src/notifications/inbox30");
const enabled = process.env.ENABLE_DIARY_REMINDERS_28_QA === "true";
const manage = (who, action, data = {}) => httpCall(who, "manageDiaryReminder28", {
  mode: "patient", therapyId: "b-active", action, ...data,
});

test("patient sets a web reminder in Lima and can withdraw it", async ({ page, context }) => {
  test.skip(process.env.RUN_DIARY_REMINDERS_28_QA !== "true");
  await context.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1"
    ? route.continue() : route.abort());
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  await db.doc("runtime_controls/privacy_17").set({ enabled: true });
  const ref = diaryReminderRef(db, accounts.B.uid, "b-active");
  const run = (instant, options) => runNotificationSchedule30QA(app, {
    clock: () => instant, ...options,
  });
  const start = Date.parse("2026-06-14T23:00:00Z");
  expect(nextDiaryOccurrence(start, { days: [0], time: "20:30" }))
    .toBe(Date.parse("2026-06-15T01:30:00Z"));

  await page.goto("/login");
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(accounts.B.uid + "@example.test");
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/registro-emocional");
  const add = page.getByRole("button", { name: "Agregar registro", exact: true });
  const settings = page.getByRole("heading", { name: "Recordatorio del diario" });

  if (!enabled) {
    await expect(add).toBeEnabled();
    await expect(settings).toHaveCount(0);
    await expect(manage("B", "save", { days: [1], time: "18:00" })).rejects
      .toMatchObject({ code: "failed-precondition" });
    await expect(run(start)).rejects.toMatchObject({ code: "failed-precondition" });
    expect((await ref.get()).exists).toBe(false);
    return;
  }

  await expect(settings).toBeVisible();
  await expect(page.getByText("Recordatorio desactivado", { exact: true })).toBeVisible();
  expect((await ref.get()).exists).toBe(false);
  await page.getByRole("button", { name: "Configurar recordatorio" }).click();
  const activate = page.getByRole("button", { name: "Activar recordatorio" });
  await expect(activate).toBeDisabled();
  await page.getByRole("checkbox", { name: "Lunes", exact: true }).check();
  await page.getByRole("checkbox", { name: "Viernes", exact: true }).check();
  await page.getByLabel("Hora de Lima").fill("18:00");
  await activate.click();
  const active = page.getByText("Recordatorio activo", { exact: true });
  await expect(active).toBeVisible();
  const initial = (await ref.get()).data();
  expect(initial).toMatchObject({ days: [1, 5], time: "18:00" });
  await manage("B", "save", { days: [5, 1], time: "18:00" });
  expect((await ref.get()).data()).toEqual(initial);
  await expect(manage("C", "status")).rejects.toMatchObject({ code: "permission-denied" });
  await expect(manage("A", "save", { mode: "psychologist", days: [1], time: "18:00" }))
    .rejects.toMatchObject({ code: "permission-denied" });
  await expect(manage("B", "save", { days: [1], time: "25:00" }))
    .rejects.toMatchObject({ code: "invalid-argument" });

  const late = await run(initial.diaryDueAtMs + 60_000);
  expect(late.outcomes).toEqual({ skipped: 1 });
  const due = (await ref.get()).get("diaryDueAtMs");
  expect(due).toBeGreaterThan(initial.diaryDueAtMs);
  expect((await run(due, { simulateFailure: true })).outcomes).toEqual({ infrastructure_error: 1 });
  const passes = await Promise.all([run(due + 1000), run(due + 1000)]);
  expect(passes.reduce((count, pass) => count + (pass.outcomes.captured || 0), 0)).toBe(1);
  const notices = db.collection(`notification_center_qa/${accounts.B.uid}/roles/patient/items`);
  const captured = await notices.get();
  expect(captured.size).toBe(1);
  expect(await captured.docs[0].ref.listCollections()).toHaveLength(0);
  expect(captured.docs[0].data()).not.toHaveProperty("therapyId");
  expect((await db.collection("notification_center_qa/patient-c/roles/patient/items").get()).empty).toBe(true);

  await page.reload();
  await page.getByRole("button", { name: /^Notificaciones/ }).click();
  const dialog = page.getByRole("dialog", { name: "Notificaciones" });
  await expect(dialog.getByText("Recordatorio personal")).toBeVisible();
  await dialog.getByRole("button", { name: "Ir al diario" }).click();
  await expect(page).toHaveURL(/\/registro-emocional$/);
  await page.getByRole("button", { name: "Editar recordatorio" }).click();
  await page.getByLabel("Hora de Lima").fill("19:00");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByRole("button", { name: "Editar recordatorio" })).toBeVisible();
  await expect(active).toBeVisible();
  expect((await ref.get()).get("time")).toBe("19:00");

  const revokedDue = (await ref.get()).get("diaryDueAtMs");
  await page.getByRole("button", { name: "Desactivar recordatorio" }).click();
  await expect(page.getByText("Recordatorio desactivado", { exact: true })).toBeVisible();
  expect((await run(revokedDue)).outcomes).toEqual({});
  expect((await ref.get()).exists).toBe(false);
  await manage("B", "save", { days: [1], time: "19:00" });
  await db.doc("terapias/b-active").update({ estado: "finalizado" });
  expect((await run((await ref.get()).get("diaryDueAtMs"))).outcomes).toEqual({ suppressed: 1 });
  await expect(manage("B", "status")).rejects.toMatchObject({ code: "permission-denied" });
  expect((await ref.get()).exists).toBe(false);
  expect((await notices.get()).size).toBe(1);
  await page.reload();
  await expect(add).toBeDisabled();
  await expect(settings).toHaveCount(0);

  // Pause and resume through the existing application API before the next tick.
  await db.doc("terapias/b-active").update({ estado: "activo" });
  await manage("B", "save", { days: [1], time: "19:00" });
  const setTherapy = (status, suffix) => httpCall("B", "changeTherapyStatus", {
    mode: "patient", therapyId: "b-active", status, requestId: `diary-reminder-${suffix}`,
  });
  await setTherapy("pausado", "pause");
  await setTherapy("activo", "resume");
  expect(await manage("B", "status")).toEqual({ enabled: false });
  await manage("B", "save", { days: [1], time: "19:00" });
  await db.doc(`privacy_17_patients/${accounts.B.uid}`).set({ status: "suspended" });
  expect((await run((await ref.get()).get("diaryDueAtMs"))).outcomes).toEqual({ suppressed: 1 });
  expect((await ref.get()).exists).toBe(false);
});
