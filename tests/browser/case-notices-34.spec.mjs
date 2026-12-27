import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test, expect } from "@playwright/test";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { httpCall, seedPatient } from "../helpers/patient-http.mjs";

const exec = promisify(execFile);
const manager = "review-admin";
const endpoint = "manageCase34Qa";
const enabled = process.env.ENABLE_CASE_34_NOTIFICATIONS_QA === "true";
const hour = 3_600_000;

test("case events cross the Web/Admin inboxes with scoped deadline reminders", async ({ page, context, browser }) => {
  test.skip(process.env.RUN_CASE_NOTICES_34_QA !== "true");
  const restrict = (route) => new URL(route.request().url()).hostname === "127.0.0.1"
    ? route.continue() : route.abort();
  await context.route("**/*", restrict);
  const clock = Number(process.env.CASE_34_QA_CLOCK_MS);
  assert.ok(Number.isSafeInteger(clock));
  const db = adminFirestore.getFirestore(await seedPatient());
  const permission = db.doc("case_34_operators_qa/" + manager);
  await permission.set({ enabled: true, categories: ["support"], canManage: true, canConfigureDeadlines: true });
  const call = (who, action, data) => httpCall(who, endpoint, {
    action, mode: who === manager ? "admin" : who === "A" ? "psychologist" : "patient", ...data,
  });
  const list = () => call(manager, "notices");
  const inbox = (who = "B") => httpCall(who, "listNotificationCenter30", { mode: who === "A" ? "psychologist" : "patient" });
  await call(manager, "publishDeadline", { category: "support", targetHours: 24, warningHours: 2,
    expectedVersion: 0, requestId: "notices-policy" });
  const create = (who, name) => call(who, "create", { category: "support", requestId: "notices-case-" + name,
    body: "Solicitud sintética.", acknowledged: true });
  const assign = (row, requestId) => call(manager, "assign", { caseId: row.id, expectedVersion: row.version,
    assigneeUid: manager, requestId });
  const first = await create("B", "patient");
  const [assigned] = await Promise.all([assign(first, "assign-patient"), assign(first, "assign-patient")]);
  const text = "Respuesta de soporte reservada.";
  await call(manager, "message", { caseId: first.id, requestId: "reply-patient", body: text, acknowledged: true });
  await call("B", "message", { caseId: first.id, requestId: "reply-admin",
    body: "Respuesta reservada del solicitante.", acknowledged: true });
  const recipientItems = (await inbox()).items;
  const tick = async (now) => JSON.parse((await exec(process.execPath,
    ["scripts/run-case-reminders-qa.cjs", "--once"], {
      cwd: process.env.CASE34_ADMIN_FUNCTIONS_DIR,
      env: { ...process.env, FUNCTIONS_EMULATOR: "true", CASE_34_QA_CLOCK_MS: String(now) },
    })).stdout);
  const loginPatient = async () => {
    await page.goto("/login");
    await page.getByRole("textbox", { name: "Correo", exact: true }).fill(accounts.B.uid + "@example.test");
    await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
    await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/);
    await page.goto("/dashboard");
    await page.getByRole("button", { name: /^Notificaciones/ }).click();
    return page.getByRole("dialog");
  };

  const openAdmin = async () => {
    const admin = await browser.newPage();
    await admin.route("**/*", restrict);
    await admin.goto(process.env.CASE34_ADMIN_ORIGIN + "/admin/casos");
    await admin.getByLabel("Correo electrónico").fill("review-admin@example.test");
    await admin.getByLabel("Contraseña").fill(password);
    await admin.getByRole("button", { name: "Iniciar sesión" }).click();
    await expect(admin.getByRole("heading", { name: "Centro de casos QA" })).toBeVisible();
    return admin;
  };
  if (!enabled) {
    assert.equal(recipientItems.length, 0);
    await assert.rejects(list(), { code: "permission-denied" });
    await assert.rejects(tick(clock + 24 * hour));
    assert.equal((await db.collection("case_34_reminder_jobs_qa").get()).size, 0);
    await expect((await loginPatient()).getByText("Sin notificaciones.")).toBeVisible();
    const admin = await openAdmin();
    try {
      await expect(admin.getByRole("button", { name: "Avisos de mis casos" })).toHaveCount(0);
    } finally { await admin.close(); }
    return;
  }

  assert.deepEqual(new Set(recipientItems.map((notice) => notice.title)),
    new Set(["Caso asignado", "Nueva respuesta en un caso"]));
  assert.equal(recipientItems.length, 2);
  assert.ok(recipientItems.every((notice) => notice.caseCode === first.code && !notice.requiresReview));
  assert.ok(!JSON.stringify(recipientItems).includes(text));
  assert.equal((await inbox("C")).items.length, 0);
  await assert.rejects(httpCall("C", "markNotificationCenter30Read", {
    mode: "patient", id: recipientItems[0].id }), { code: "permission-denied" });
  await db.doc("privacy_17_patients/" + accounts.B.uid).set({ status: "suspended" });
  await assert.rejects(inbox(), { code: "permission-denied" });
  await db.doc("privacy_17_patients/" + accounts.B.uid).delete();

  assert.equal((await tick(clock + 22 * hour - 1)).created, 0);
  const near = await Promise.all([tick(clock + 22 * hour), tick(clock + 22 * hour)]);
  assert.equal(near.reduce((sum, run) => sum + run.created, 0), 1);
  assert.equal((await tick(clock + 24 * hour)).created, 1);
  assert.equal((await tick(clock + 24 * hour)).created, 0);
  const adminItems = (await list()).items;
  assert.deepEqual(new Set(adminItems.map(({ title }) => title)), new Set([
    "Caso asignado", "Nueva respuesta en un caso", "Caso próximo a vencer", "Caso vencido",
  ]));

  const webDialog = await loginPatient();
  await expect(webDialog.getByText("Caso asignado", { exact: true })).toBeVisible();
  await expect(webDialog.getByText("Nueva respuesta en un caso")).toBeVisible();
  await expect(webDialog.getByText(text)).toHaveCount(0);
  await webDialog.getByRole("button", { name: "Ir a mis casos" }).first().click();
  await expect(page.getByRole("heading", { name: "Centro de casos" })).toBeVisible();

  const admin = await openAdmin();
  try {
    await admin.getByRole("button", { name: "Avisos de mis casos" }).click();
    await expect(admin.getByText("Caso próximo a vencer", { exact: true })).toBeVisible();
    await admin.getByText("Caso vencido", { exact: true }).click();
    await expect(admin.getByRole("dialog").getByText(first.code, { exact: true })).toBeVisible();
    assert.ok((await list()).items.find(({ title }) => title === "Caso vencido").readAtMs);
  } finally { await admin.close(); }

  const current = await call(manager, "get", { caseId: assigned.id });
  const reviewing = await call(manager, "state", { caseId: first.id, expectedVersion: current.version,
    status: "in_review", requestId: "case-review" });
  const resolved = await call(manager, "state", { caseId: first.id, expectedVersion: reviewing.version,
    status: "resolved", requestId: "case-resolve", reason: "Resolución de prueba.", acknowledged: true });
  assert.ok((await inbox()).items.some(({ title }) => title === "Caso resuelto"));
  assert.ok(!(await list()).items.some(({ title }) => title === "Caso vencido"));
  await call("B", "reopen", { caseId: first.id, expectedVersion: resolved.version,
    requestId: "reopen-notice", body: "Solicito retomar la revisión.", acknowledged: true });
  assert.ok((await list()).items.some(({ title }) => title === "Caso reabierto"));
  assert.equal((await tick(clock + 24 * hour)).created, 0);

  const pro = await create("A", "professional");
  await assign(pro, "assign-professional");
  assert.equal((await inbox("A")).items[0].caseCode, pro.code);
  await db.doc("privacy_17_professionals/therapist-a").set({ status: "closing" });
  assert.equal((await inbox("A")).unreadCount, 0);
  const archived = await create("B", "archived");
  await assign(archived, "assign-archived");
  await db.doc("case_34_cases_qa/" + archived.id).update({ status: "closed", archivedAtMs: clock });
  // Leave its synthetic queue entry stale to exercise revalidation at delivery.
  await db.doc("case_34_reminder_jobs_qa/" + pro.id).update({ nextAtMs: clock + 25 * hour });
  assert.equal((await tick(clock + 24 * hour)).created, 0);
  await permission.update({ enabled: false });
  assert.equal((await tick(clock + 25 * hour)).created, 0);
  await assert.rejects(list(), { code: "permission-denied" });
  assert.equal((await db.collection("case_34_reminder_jobs_qa").get()).size, 0);
  assert.ok((await db.collectionGroup("email_outbox").get()).empty);
});
