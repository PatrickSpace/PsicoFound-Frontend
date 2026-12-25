import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { accounts, password, seedFollowup } from "../helpers/followup-fixtures.mjs";
import { adminApps, adminAuth, adminFirestore } from "../helpers/admin-sdk.mjs";

const require = createRequire(import.meta.url);
const { enqueueNotification30QA, captureUrgentEmail30QA, tickUrgentReminder30QA, runNotificationSchedule30QA } =
  require("../../functions/src/notifications/inbox30");
const adminDir = process.env.QA30_ADMIN_REPO;
const origin = "http://127.0.0.1:5331";
const adminUrl = origin + "/qa/notifications/operations";
const minute = 60_000;

function startAdmin() {
  return spawn(process.execPath, [
    "node_modules/vite/bin/vite.js", "--mode", "notifications-qa",
    "--host", "127.0.0.1", "--port", "5331", "--strictPort",
  ], { cwd: adminDir, stdio: "inherit", env: {
    ...process.env, ENABLE_NOTIFICATIONS_30_QA: "true", ENABLE_NOTIFICATIONS_30_SHARED_QA: "true",
  } });
}

async function openInbox(page, who, mode) {
  await page.goto("/login");
  await page.evaluate(value => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(accounts[who].uid + "@example.test");
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(mode === "patient" ? "/sesiones" : "/psicologo/sesiones");
  await page.getByRole("button", { name: "Notificaciones, 1 sin leer" }).click();
  return page.getByRole("dialog", { name: "Notificaciones" });
}

test("operations panel reads actual Web App notices and lifecycle changes", async ({ page, browser }) => {
  test.skip(process.env.ENABLE_NOTIFICATION_CENTER_30_OPERATIONS_QA !== "true");
  test.setTimeout(120_000);
  expect(adminDir).toBeTruthy();
  expect(process.env.GCLOUD_PROJECT).toBe("demo-lurems-followup");
  expect(process.env.FIRESTORE_EMULATOR_HOST).toBe("127.0.0.1:8080");
  expect(process.env.FIREBASE_AUTH_EMULATOR_HOST).toBe("127.0.0.1:9099");
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const auth = adminAuth.getAuth(app);
  const uid = "operations-admin-30";
  const email = uid + "@example.test";
  await auth.createUser({ uid, email, password, emailVerified: true });
  await auth.setCustomUserClaims(uid, { roles: ["admin"] });
  const server = startAdmin();
  const exited = once(server, "exit");
  const start = Date.now() - 20 * minute;
  const emit = (eventId, who, mode, extra = {}, offset = 0) =>
    enqueueNotification30QA(app, {
      eventId, recipientUid: accounts[who].uid, mode, priority: "urgent", therapyId: "b-active", ...extra,
    }, start + offset);
  const lookup = async (target) => {
    const source = await db.doc(`notification_center_qa/${target.recipientUid}/roles/${target.mode}/items/${target.id}`).get();
    return source.get("operationsReference");
  };
  const tick = (target, elapsed, simulateFailure = false) =>
    tickUrgentReminder30QA(app, target, { clock: () => start + elapsed * minute, simulateFailure });
  const contexts = [];
  try {
    await expect.poll(async () => (await fetch(adminUrl).catch(() => null))?.status).toBe(200);
    const professional = { id: (await emit("operations-professional", "A", "psychologist")).id,
      recipientUid: accounts.A.uid, mode: "psychologist" };
    const patient = { id: (await emit("operations-patient", "B", "patient")).id,
      recipientUid: accounts.B.uid, mode: "patient" };
    const [professionalRef, patientRef] = await Promise.all([lookup(professional), lookup(patient)]);
    for (let i = 1; i <= 10; i++) {
      await emit("operations-general-" + i, "D", "patient", {
        priority: "general", therapyId: undefined,
      }, -i);
    }
    await page.goto(adminUrl);
    await page.waitForFunction(() => !!document.querySelector("#login")?.onsubmit);
    await page.getByLabel("Correo de prueba").fill(email);
    await page.getByLabel("Contraseña de prueba").fill(password);
    await page.getByText("Entrar", { exact: true }).click();
    await expect(page.getByText("Página 1")).toBeVisible();
    await expect(page.locator("article")).toHaveCount(10);
    await page.getByRole("button", { name: "Siguiente" }).click();
    await expect(page.getByText("Página 2")).toBeVisible();
    await expect(page.locator("article")).toHaveCount(2);
    await page.getByRole("button", { name: "Anterior" }).click();
    await expect(page.getByText("Página 1")).toBeVisible();
    const card = ref => page.locator("article").filter({ has: page.getByText("Ref. " + ref, { exact: true }) });
    const professionalCard = card(professionalRef);
    const patientCard = card(patientRef);
    const refresh = async () => {
      const responsePromise = page.waitForResponse(res => res.url() === adminUrl + "/list");
      await page.getByRole("button", { name: "Consultar", exact: true }).click();
      const response = await responsePromise;
      expect(response.status()).toBe(200);
      return (await response.json()).items;
    };

    const [patientContext, psychContext] = await Promise.all([
      browser.newContext({ viewport: page.viewportSize(), baseURL: "http://127.0.0.1:5178" }),
      browser.newContext({ viewport: page.viewportSize(), baseURL: "http://127.0.0.1:5178" }),
    ]);
    contexts.push(patientContext, psychContext);
    const patientInbox = await openInbox(await patientContext.newPage(), "B", "patient");
    const psychInbox = await openInbox(await psychContext.newPage(), "A", "psychologist");
    await expect(patientInbox.getByRole("button", { name: "Confirmar revisión" })).toHaveCount(0);
    for (const inbox of [patientInbox, psychInbox]) {
      await inbox.getByRole("button", { name: "Marcar como leída" }).click();
      await expect(inbox.getByText("Leída", { exact: true })).toBeVisible();
    }
    const displayBeforeReview = await refresh();
    const byRef = (items, ref) => items.find(item => item.reference === ref);
    expect(byRef(displayBeforeReview, professionalRef)).toMatchObject({
      reviewState: "pending", reviewedAt: null, recipientRole: "psychologist", createdAt: start,
    });
    expect(byRef(displayBeforeReview, patientRef)).toMatchObject({ reviewState: "not_applicable", recipientRole: "patient" });
    expect(byRef(displayBeforeReview, professionalRef).readAt).toBeGreaterThanOrEqual(start);
    await expect(professionalCard).toContainText("Pendiente");
    await expect(patientCard.getByText("Sin leer", { exact: true })).toHaveCount(0);

    expect(await captureUrgentEmail30QA(app, professional, { simulateFailure: true })).toEqual({ status: "retryable" });
    const failed = byRef(await refresh(), professionalRef);
    expect(failed.deliveryState).toBe("retryable");
    expect(failed.deliveryUpdatedAt).toBeGreaterThanOrEqual(failed.readAt);
    await captureUrgentEmail30QA(app, professional);
    await captureUrgentEmail30QA(app, patient);
    expect(await tick(professional, 15, true)).toEqual({ status: "retryable" });
    const afterCapture = await refresh();
    expect(byRef(afterCapture, professionalRef)).toMatchObject({
      deliveryState: "captured", lastReminderState: "retryable", nextReminderAtMs: start + 16 * minute,
    });
    expect(byRef(afterCapture, patientRef)).toMatchObject({
      deliveryState: "captured", reminderState: "not_applicable", reviewedAt: null,
    });
    expect(await tick(professional, 16)).toEqual({ status: "captured" });
    for (const [key, value] of Object.entries({
      priority: "urgent", recipientRole: "psychologist", reviewState: "pending",
      deliveryState: "captured", reminderState: "active",
    })) await page.locator(`select[name="${key}"]`).selectOption(value);
    const [active] = await refresh();
    expect(active).toMatchObject({
      reference: professionalRef, remindersCaptured: 1, lastReminderState: "captured",
      nextReminderAtMs: start + 61 * minute,
    });
    expect(active.lastReminderCapturedAt).toBeGreaterThanOrEqual(active.deliveryUpdatedAt);
    await expect(page.locator("article")).toHaveCount(1);
    await expect(professionalCard.getByText("Activos", { exact: true })).toBeVisible();

    await psychInbox.getByRole("button", { name: "Confirmar revisión" }).click();
    await expect(psychInbox.getByText(/Revisada ·/)).toBeVisible();
    expect(await tick(professional, 61)).toEqual({ status: "stopped" });
    await page.locator('select[name="reviewState"]').selectOption("reviewed");
    await page.locator('select[name="reminderState"]').selectOption("stopped");
    const [reviewed] = await refresh();
    expect(reviewed).toMatchObject({
      reference: professionalRef, reviewState: "reviewed", reminderState: "stopped",
      reminderStopReason: "already_reviewed", nextReminderAtMs: null, remindersCaptured: 1,
    });
    expect(reviewed.reviewedAt).toBeGreaterThanOrEqual(reviewed.readAt);
    await expect(professionalCard.getByText("Revisión confirmada", { exact: true })).toBeVisible();

    const revoked = { ...professional, id: (await emit("operations-revoked", "A", "psychologist")).id };
    const revokedRef = await lookup(revoked);
    await tick(revoked, 15, true);
    await db.doc(`privacy_17_patients/${accounts.B.uid}/blocked/therapist-a`).set({ blocked: true });
    await captureUrgentEmail30QA(app, revoked);
    expect(await tick(revoked, 16)).toEqual({ status: "stopped" });
    await page.locator('select[name="reviewState"]').selectOption("pending");
    await page.locator('select[name="deliveryState"]').selectOption("suppressed");
    const [blocked] = await refresh();
    expect(blocked).toMatchObject({
      reference: revokedRef, reviewState: "pending", reminderStopReason: "authorization_changed",
      lastReminderState: "suppressed", remindersCaptured: 0, nextReminderAtMs: null,
    });
    await expect(card(revokedRef).getByText("Autorización modificada")).toBeVisible();
    const operationalPayload = JSON.stringify([active, reviewed, blocked]);
    expect(operationalPayload).not.toContain(professional.id);
    expect(operationalPayload).not.toContain(patient.id);
    expect(operationalPayload).not.toMatch(
      /patient-b|professional-a|therapist-a|b-active|operations-professional|operations-revoked|@example\.test/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await auth.setCustomUserClaims(uid, { roles: ["patient"] });
    await page.getByRole("button", { name: "Consultar", exact: true }).click();
    await expect(page.getByText("Acceso denegado.")).toBeVisible();
    await expect(page.locator("article")).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    server.kill();
    await exited;
    await auth.deleteUser(uid);
    await adminApps.deleteApp(app);
  }
});

test("periodic QA passes update both inboxes and the Admin panel", async ({ page, browser }) => {
  test.skip(process.env.ENABLE_NOTIFICATION_CENTER_30_SCHEDULE_QA !== "true");
  test.setTimeout(120_000);
  expect(adminDir).toBeTruthy();
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const auth = adminAuth.getAuth(app);
  const uid = "schedule-admin-30";
  await auth.createUser({ uid, email: uid + "@example.test", password, emailVerified: true });
  await auth.setCustomUserClaims(uid, { roles: ["admin"] });
  const start = Date.now() - 30 * minute;
  const server = startAdmin();
  const exited = once(server, "exit");
  const contexts = [];
  try {
    await expect.poll(async () => (await fetch(adminUrl).catch(() => null))?.status).toBe(200);
    for (const [who, mode] of [["B", "patient"], ["A", "psychologist"]]) {
      await enqueueNotification30QA(app, {
        eventId: "schedule-browser", recipientUid: accounts[who].uid, mode,
        priority: "urgent", therapyId: "b-active",
      }, start);
    }
    const pass = minutes => runNotificationSchedule30QA(app, { clock: () => start + minutes * minute });
    expect((await pass(0)).outcomes).toEqual({ captured: 2 });
    await page.goto(adminUrl);
    await page.waitForFunction(() => !!document.querySelector("#login")?.onsubmit);
    await page.getByLabel("Correo de prueba").fill(uid + "@example.test");
    await page.getByLabel("Contraseña de prueba").fill(password);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page.locator("article")).toHaveCount(2);

    for (const [who, mode] of [["B", "patient"], ["A", "psychologist"]]) {
      const context = await browser.newContext({ viewport: page.viewportSize(), baseURL: "http://127.0.0.1:5178" });
      contexts.push(context);
      const inbox = await openInbox(await context.newPage(), who, mode);
      await inbox.getByRole("button", { name: "Marcar como leída" }).click();
      await expect(inbox.getByText("Leída", { exact: true })).toBeVisible();
      if (mode === "patient") {
        await expect(inbox.getByRole("button", { name: "Confirmar revisión" })).toHaveCount(0);
      } else {
        expect((await pass(15)).outcomes).toEqual({ captured: 1 });
        await expect(inbox.getByText("Pendiente de revisión")).toBeVisible();
        await inbox.getByRole("button", { name: "Confirmar revisión" }).click();
        await expect(inbox.getByText(/Revisada ·/)).toBeVisible();
      }
    }

    expect((await pass(60)).outcomes).toEqual({ stopped: 1 });
    const responsePromise = page.waitForResponse(res => res.url() === adminUrl + "/list");
    await page.getByRole("button", { name: "Consultar", exact: true }).click();
    const response = await responsePromise;
    expect(response.ok()).toBe(true);
    const { items } = await response.json();
    expect(items.find(item => item.recipientRole === "psychologist")).toMatchObject({
      reviewState: "reviewed", reminderState: "stopped", remindersCaptured: 1,
      nextReminderAtMs: null, deliveryState: "captured",
    });
    expect(items.find(item => item.recipientRole === "patient")).toMatchObject({
      reviewState: "not_applicable", reminderState: "not_applicable",
      remindersCaptured: 0, deliveryState: "captured",
    });
    await expect(page.getByText("Revisión confirmada", { exact: true })).toBeVisible();
    expect((await db.collection("notification_center_30_schedule_qa").get()).empty).toBe(true);
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    server.kill();
    await exited;
    await auth.deleteUser(uid);
    await adminApps.deleteApp(app);
  }
});
