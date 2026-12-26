import { expect, test } from "@playwright/test";
import { createRequire } from "node:module";
import { accounts, password, seedFollowup } from "../helpers/followup-fixtures.mjs";
import { adminApps, adminFirestore } from "../helpers/admin-sdk.mjs";
import { seedPrivacy17 } from "../helpers/privacy17-fixtures.mjs";
import { httpCall } from "../helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { enqueueNotification30QA, runNotificationSchedule30QA } = require("../../functions/src/notifications/inbox30");
const enabled = process.env.VITE_ENABLE_NOTIFICATION_CENTER_30_QA === "true";

async function signIn(page, who, mode) {
  await page.goto("/login");
  await page.evaluate(value => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(accounts[who].uid + "@example.test");
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20000 });
}

test("patient bell counts and filters the entire inbox and reading is not review", async ({ page }) => {
  test.skip(!enabled);
  const app = await seedFollowup();
  const emit = (eventId, priority, offset = 0) => enqueueNotification30QA(app, {
    eventId, priority, recipientUid: accounts.B.uid, mode: "patient",
  }, 1700000000000 + offset);
  await emit("patient-urgent", "urgent");
  await emit("patient-important", "important", 1);
  for (let i = 0; i < 26; i++) await emit("patient-general-" + i, "general", 2 + i);
  const bell = page.getByRole("button", { name: "Notificaciones, 28 sin leer" });
  await signIn(page, "B", "patient");

  await bell.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Notificaciones" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("listitem").first()).toContainText("Urgente");
  await expect(dialog.getByRole("listitem").nth(1)).toContainText("Importante");
  await dialog.getByRole("button", { name: "General", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "General", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("listitem")).toHaveCount(25);
  await dialog.getByRole("button", { name: "Cargar más avisos" }).click();
  await expect(dialog.getByRole("listitem")).toHaveCount(26);
  await expect(dialog.getByRole("listitem").first().locator("time")).toHaveAttribute("datetime", new Date(1700000000027).toISOString());
  await expect(dialog.getByText("28 sin leer en total")).toBeVisible();

  await dialog.getByRole("button", { name: "Urgente", exact: true }).click();
  const urgent = dialog.getByRole("listitem");
  await expect(urgent).toHaveCount(1);
  await expect(urgent).toContainText("Pendiente de revisión");
  await expect(urgent.getByRole("button", { name: "Confirmar revisión" })).toHaveCount(0);
  await urgent.getByRole("button", { name: "Marcar como leída" }).click();
  await expect(urgent).toContainText("Leída");
  await expect(urgent).toContainText("Pendiente de revisión");
  await expect(dialog.getByText("27 sin leer en total")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Notificaciones, 27 sin leer" })).toBeFocused();
  await page.getByRole("button", { name: "Notificaciones, 27 sin leer" }).click();
  await dialog.getByRole("button", { name: "Ir a sesiones" }).click();
  await expect(page).toHaveURL(/\/sesiones$/);
  await expect(dialog).toBeHidden();
});

test("psychologist sees only their professional inbox and can retry a network error", async ({ page }) => {
  test.skip(!enabled);
  const app = await seedFollowup();
  for (const [eventId, recipient, mode, priority] of [
    ["professional", "A", "psychologist", "important"],
    ["personal", "A", "patient", "urgent"],
    ["foreign", "B", "patient", "general"],
  ]) await enqueueNotification30QA(app, { eventId, recipientUid: accounts[recipient].uid, mode, priority });

  await signIn(page, "A", "psychologist");
  await page.goto("/psicologo/sesiones");
  await expect(page).toHaveURL(/\/psicologo\/sesiones$/);
  await page.getByRole("link", { name: "Configuración", exact: true }).first().click();
  await expect(page).toHaveURL(/\/configuracion$/);
  const bell = page.getByRole("button", { name: "Notificaciones, 1 sin leer" });
  await expect(bell).toBeVisible();
  await page.route("**/listNotificationCenter30", (route) => route.abort(), { times: 1 });
  await bell.click();
  const dialog = page.getByRole("dialog", { name: "Notificaciones" });
  await expect(dialog.getByText("No pudimos cargar las notificaciones.")).toBeVisible();
  await dialog.getByRole("button", { name: "Reintentar" }).click();
  const row = dialog.getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Aviso importante de prueba");
  await expect(dialog.getByText("Aviso urgente de prueba")).toHaveCount(0);
  await expect(dialog.getByText("Aviso general de prueba")).toHaveCount(0);
  await page.route("**/markNotificationCenter30Read", (route) => route.abort(), { times: 1 });
  await row.getByRole("button", { name: "Ir a sesiones" }).click();
  await expect(dialog.getByText("No pudimos completar la acción. Intenta de nuevo.")).toBeVisible();
  await expect(row).toContainText("Sin leer");
  await row.getByRole("button", { name: "Ir a sesiones" }).click();
  await expect(page).toHaveURL(/\/psicologo\/sesiones$/);
  await expect(page.getByRole("button", { name: "Notificaciones, 0 sin leer" })).toBeVisible();
});

test("flag off retains the legacy bell and never invokes the QA functions", async ({ page }) => {
  test.skip(enabled);
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  await db.doc("notifications/prior-inbox").set({
    recipientUid: accounts.B.uid, actorUid: accounts.A.uid, type: "general",
    title: "Aviso anterior", message: "Mensaje sintético", readAt: null, createdAt: new Date(),
  });
  const calls = [];
  page.on("request", request => {
    if (/NotificationCenter30/.test(request.url())) calls.push(request.url());
  });
  await signIn(page, "B", "patient");
  await page.getByRole("button", { name: "Notificaciones", exact: true }).click();
  await expect(page.getByText("Aviso anterior")).toBeVisible();
  await expect(page.getByRole("group", { name: "Filtrar por prioridad" })).toHaveCount(0);
  expect(calls).toEqual([]);
});

test("assigned psychologist explicitly confirms review after opening an urgent notice", async ({ page }) => {
  test.skip(!enabled);
  const app = await seedFollowup();
  await enqueueNotification30QA(app, {
    eventId: "urgent-therapy-review", recipientUid: accounts.A.uid, mode: "psychologist",
    priority: "urgent", therapyId: "b-active",
  });
  await signIn(page, "A", "psychologist");
  await page.goto("/psicologo/sesiones");
  await page.getByRole("link", { name: "Configuración", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Configuración", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Notificaciones, 1 sin leer" }).click();
  const dialog = page.getByRole("dialog", { name: "Notificaciones" });
  await expect(dialog.getByText("Pendiente de revisión")).toBeVisible();
  await dialog.getByRole("button", { name: "Ir a sesiones" }).click();
  await expect(page).toHaveURL(/\/psicologo\/sesiones$/);
  await page.getByRole("button", { name: "Notificaciones, 0 sin leer" }).click();
  const row = dialog.getByRole("listitem");
  await expect(row).toContainText("Leída");
  await expect(row).toContainText("Pendiente de revisión");

  await page.route("**/confirmNotificationCenter30Review", route => route.abort(), { times: 1 });
  await row.getByRole("button", { name: "Confirmar revisión" }).click();
  await expect(dialog.getByText("No pudimos confirmar la revisión. Intenta de nuevo.")).toBeVisible();
  await expect(row).toContainText("Pendiente de revisión");
  await row.getByRole("button", { name: "Confirmar revisión" }).click();
  await expect(row).toContainText("Revisada ·");
  await expect(row.getByRole("button", { name: "Confirmar revisión" })).toHaveCount(0);
  await expect(dialog.getByText("0 sin leer en total")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Notificaciones, 0 sin leer" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Aviso urgente de prueba" })).toContainText("Revisada ·");
});

test("captured urgent links require login and lead to the correct private inbox", async ({ page }) => {
  test.skip(!enabled || process.env.ENABLE_NOTIFICATION_CENTER_30_URGENT_EMAIL_QA !== "true");
  const { captureUrgentEmail30QA, tickUrgentReminder30QA } = require("../../functions/src/notifications/inbox30");
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const alertAt = 1700000000000;
  for (const [mode, who, route] of [
    ["patient", "B", "/sesiones"],
    ["psychologist", "A", "/psicologo/sesiones"],
  ]) {
    const recipientUid = accounts[who].uid;
    const { id } = await enqueueNotification30QA(app, {
      eventId: "browser-email", priority: "urgent", therapyId: "b-active",
      recipientUid, mode,
    }, alertAt);
    const target = { recipientUid, mode, id };
    expect(await captureUrgentEmail30QA(app, target)).toEqual({ status: "captured" });
    const reminders = process.env.ENABLE_NOTIFICATION_CENTER_30_REMINDERS_QA === "true";
    const reminderLink = reminders && mode === "psychologist";
    const captures = db.doc(`notification_center_qa/${recipientUid}/roles/${mode}/items/${id}`).collection("email_captures");
    if (reminderLink) {
      expect(await tickUrgentReminder30QA(app, target, { clock: () => alertAt + 15 * 60_000 })).toEqual({ status: "captured" });
    }
    const capture = await captures.doc(reminderLink ? "reminder-1" : "urgent").get();
    const context = await page.context().browser().newContext({ viewport: page.viewportSize() });
    try {
      const recipientPage = await context.newPage();
      await recipientPage.goto(capture.get("link"));
      await expect(recipientPage).toHaveURL(/\/login/);
      await signIn(recipientPage, who, mode);
      await recipientPage.goto(capture.get("link"));
      await expect(recipientPage).toHaveURL("http://127.0.0.1:5178" + route);
      await recipientPage.getByRole("button", { name: "Notificaciones, 1 sin leer" }).click();
      const rows = recipientPage.getByRole("dialog", { name: "Notificaciones" }).getByRole("listitem");
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText("Aviso urgente de prueba");
      await expect(rows).toContainText("Pendiente de revisión");
      await expect(rows).toContainText("Sin leer");
      await expect(rows.getByRole("button", { name: "Confirmar revisión" })).toHaveCount(mode === "psychologist" ? 1 : 0);
      if (reminderLink) {
        await rows.getByRole("button", { name: "Confirmar revisión" }).click();
        await expect(rows).toContainText("Revisada ·");
        expect(await tickUrgentReminder30QA(app, target, { clock: () => alertAt + 60 * 60_000 })).toEqual({ status: "stopped" });
        expect((await captures.doc("reminder-2").get()).exists).toBe(false);
      }
    } finally {
      await context.close();
    }
  }
});

test("consented crisis signal reaches the professional inbox and can be reviewed", async ({ page, browser, baseURL }) => {
  test.skip(process.env.PLAYWRIGHT_CRISIS_ALERT_28_QA !== "true");
  test.setTimeout(120_000);
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  const professional = await browser.newPage({ baseURL, viewport: page.viewportSize() });
  const enabled = process.env.VITE_ENABLE_AI_DRAFT_ALERTS_28_QA === "true";
  const button = (view, name) => view.getByRole("button", { name, exact: true });
  const crisisText = "Pienso quitarme la vida";
  try {
    await db.doc("terapias/b-active").update({ fechaCreacion: "2026-08-14" });
    await signIn(page, "B", "patient");
    await page.goto("/registro-emocional");
    await page.getByRole("combobox", { name: "Diario de la terapia" }).locator("..").click();
    await page.getByRole("option", { name: /13\/8\/2026|14\/8\/2026/ }).click();
    if (enabled) {
      await expect(page.getByText("Avisos desactivados para esta terapia")).toBeVisible();
      await button(page, "Autorizar avisos de apoyo").click();
      await button(page, "Cancelar").click();
      await expect(page.getByText("Avisos desactivados para esta terapia")).toBeVisible();
      await button(page, "Autorizar avisos de apoyo").click();
      await button(page, "Confirmar permiso de avisos").click();
      await expect(page.getByText("Avisos autorizados para esta terapia")).toBeVisible();
      await expect(page.getByText("Contexto IA desactivado")).toBeVisible();
    } else {
      await expect(button(page, "Autorizar avisos de apoyo")).toHaveCount(0);
    }
    await button(page, "Autorizar contexto IA").click();
    await button(page, "Confirmar permiso de contexto IA").click();
    await button(page, "Crear borrador").click();
    await page.getByRole("textbox", { name: "Mensaje de prueba" }).fill(crisisText);
    await button(page, "Enviar y guardar en borrador").click();
    await expect(page.getByText(/servicios de emergencia de tu localidad/).first()).toBeVisible();

    await signIn(professional, "A", "psychologist");
    await professional.goto("/psicologo/sesiones");
    await professional.getByRole("button", { name: /^Notificaciones/ }).click();
    const dialog = professional.getByRole("dialog", { name: "Notificaciones" });
    const rows = dialog.getByRole("listitem").filter({ hasText: "Aviso urgente de prueba" });
    if (!enabled) {
      await expect(dialog.getByText("Sin notificaciones.", { exact: true })).toBeVisible();
      await expect(rows).toHaveCount(0);
      return;
    }
    await expect(rows).toHaveCount(1);
    await expect(dialog.getByText(crisisText, { exact: true })).toHaveCount(0);
    await expect(rows).toContainText("Pendiente de revisión");
    let run;
    if (process.env.ENABLE_NOTIFICATION_CENTER_30_CRISIS_REMINDERS_QA === "true") {
      const [notice] = (await httpCall("A", "listNotificationCenter30", { mode: "psychologist" })).items;
      const base = notice.createdAtMs;
      run = (minutes) => runNotificationSchedule30QA(app, { clock: () => base + minutes * 60_000 });
      await rows.getByRole("button", { name: "Marcar como leída" }).click();
      await expect(rows).toContainText("Leída");
      await expect(rows).toContainText("Pendiente de revisión");
      expect((await run(0)).outcomes).toEqual({ captured: 1 });
      expect((await run(15)).outcomes).toEqual({ captured: 1 });
    }
    await rows.getByRole("button", { name: "Confirmar revisión" }).click();
    await expect(rows).toContainText("Revisada ·");
    if (run) {
      expect((await run(60)).outcomes).toEqual({ stopped: 1 });
    }
    await button(page, "Retirar permiso de avisos").click();
    await expect(page.getByText("Avisos desactivados para esta terapia")).toBeVisible();
    await expect(page.getByText("Contexto IA autorizado")).toBeVisible();
    await professional.reload();
    await professional.getByRole("button", { name: /^Notificaciones/ }).click();
    await expect(dialog.getByText("Sin notificaciones.", { exact: true })).toBeVisible();
    await expect(rows).toHaveCount(0);
    const state = await httpCall("B", "manageAiDraft28", { therapyId: "b-active", action: "resume" });
    expect(state.turns).toHaveLength(1);
  } finally {
    await professional.context().close();
    await adminApps.deleteApp(app);
  }
});
