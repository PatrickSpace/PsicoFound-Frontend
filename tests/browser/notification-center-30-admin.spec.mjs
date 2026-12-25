import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { accounts, password, seedFollowup } from "../helpers/followup-fixtures.mjs";
import { adminAuth, adminFirestore } from "../helpers/admin-sdk.mjs";

const require = createRequire(import.meta.url);
const { enqueueNotification30QA, tickUrgentReminder30QA } = require("../../functions/src/notifications/inbox30");
const adminUrl = "http://127.0.0.1:5330/qa/notifications";
const adminDir = process.env.QA30_ADMIN_REPO;
const enabled = process.env.ENABLE_NOTIFICATION_CENTER_30_ADMIN_CADENCE_QA === "true";
const min = 60_000;

test("Admin publishes shared cadence and Web App preserves the policy assigned at creation", async ({ page }) => {
  test.skip(!enabled);
  assert.ok(adminDir, "Set QA30_ADMIN_REPO to the tested Admin checkout");
  assert.equal(process.env.GCLOUD_PROJECT, "demo-lurems-followup");
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const auth = adminAuth.getAuth(app);
  const admin = "cadence-admin-30";
  await auth.createUser({ uid: admin, email: admin + "@example.test", password, emailVerified: true });
  await auth.setCustomUserClaims(admin, { roles: ["admin"] });
  await auth.setCustomUserClaims(accounts.A.uid, { roles: ["psychologist"] });
  await auth.setCustomUserClaims(accounts.B.uid, { roles: ["patient"] });

  const server = spawn(process.execPath, [
    "node_modules/vite/bin/vite.js", "--mode", "notifications-qa",
    "--host", "127.0.0.1", "--port", "5330", "--strictPort",
  ], { cwd: adminDir, stdio: "inherit", env: {
    ...process.env, ENABLE_NOTIFICATIONS_30_QA: "true", ENABLE_NOTIFICATIONS_30_SHARED_QA: "true",
  } });
  const exited = once(server, "exit");
  const pointer = db.doc("notification_center_30_admin_qa/current");
  const initialTime = Date.now();
  const notify = (eventId, mode = "psychologist") => enqueueNotification30QA(app, {
    eventId, recipientUid: mode === "psychologist" ? accounts.A.uid : accounts.B.uid,
    mode, priority: "urgent", therapyId: "b-active",
  }, initialTime);
  const tick = ({ id }, minutes, uid = accounts.A.uid, mode = "psychologist") =>
    tickUrgentReminder30QA(app, { id, recipientUid: uid, mode }, { clock: () => initialTime + minutes * min });
  const professionalNotice = id =>
    db.doc(`notification_center_qa/${accounts.A.uid}/roles/psychologist/items/${id}`);

  try {
    await expect.poll(async () => (await fetch(adminUrl).catch(() => null))?.status).toBe(200);
    await page.goto(adminUrl);
    async function adminLogin(uid) {
      await page.getByLabel("Correo de prueba").fill(uid + "@example.test");
      await page.getByLabel("Contraseña de prueba").fill(password);
      await page.getByText("Entrar").click();
    }
    for (const who of [accounts.B.uid, accounts.A.uid]) {
      await adminLogin(who);
      await expect(page.getByText("Acceso denegado.")).toBeVisible();
      assert.equal((await pointer.get()).exists, false);
    }
    const baseline = await notify("before-version");
    await expect.poll(async () => (await professionalNotice(baseline.id).get()).get("reminderPolicy.version")).toBe("default-v1");

    await adminLogin(admin);
    await expect(page.getByText(/Sin versión/)).toBeVisible();
    await page.getByText("Guardar versión QA").click();
    await expect(page.getByText(/Versión 1 · 15 min/)).toBeVisible();
    const first = await notify("with-v1");
    await page.locator('input[name="first"]').fill("75");
    await page.locator('input[name="second"]').fill("105");
    await page.locator('input[name="repeat"]').fill("300");
    await page.getByText("Guardar versión QA").click();
    await expect(page.getByText(/Versión 2 · 75 min/)).toBeVisible();
    const second = await notify("with-v2");
    assert.equal((await pointer.get()).get("version"), 2);
    assert.deepEqual(await notify("with-v1"), { id: first.id, created: false });
    assert.deepEqual(await tick(first, 14), { status: "not_due" });
    assert.deepEqual(await tick(first, 15), { status: "captured" });
    assert.deepEqual(await tick(second, 74), { status: "not_due" });
    assert.deepEqual(await tick(second, 75), { status: "captured" });
    assert.equal((await professionalNotice(first.id).get()).get("reminderPolicy.version"), "admin-v1");
    assert.deepEqual((await professionalNotice(second.id).get()).get("reminderPolicy"), {
      version: "admin-v2", firstMinutes: 75, secondMinutes: 105, repeatMinutes: 300,
    });
    await pointer.set({ version: 3 });
    await assert.rejects(notify("missing-version"), { code: "failed-precondition" });
    await pointer.collection("versions").doc("3").set({
      version: 3, previousVersion: 2, actorUid: admin, createdAt: Date.now(),
      first: 10, second: 105, repeat: 300,
    });
    await assert.rejects(notify("invalid-version"), { code: "failed-precondition" });
    await pointer.delete();
    await assert.rejects(notify("orphaned-versions"), { code: "failed-precondition" });
    assert.equal((await professionalNotice(second.id).collection("reminder_state").doc("urgent").get()).get("dueAtMs"), initialTime + 105 * min);
    assert.deepEqual(await tick(baseline, 15), { status: "captured" });
    const patientNotice = await notify("patient-independent", "patient");
    await assert.rejects(tick(patientNotice, 75, accounts.B.uid, "patient"), { code: "permission-denied" });

    for (const [who, mode, path, unread] of [
      [accounts.B.uid, "patient", "/sesiones", 1],
      [accounts.A.uid, "psychologist", "/psicologo/sesiones", 3],
    ]) {
      const context = await page.context().browser().newContext({ viewport: page.viewportSize() });
      try {
        const web = await context.newPage();
        await web.goto("http://127.0.0.1:5178/login");
        await web.evaluate(value => localStorage.setItem("psicofound-active-mode", value), mode);
        await web.getByRole("textbox", { name: "Correo", exact: true }).fill(who + "@example.test");
        await web.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
        await web.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
        await expect(web).not.toHaveURL(/\/login/);
        await web.goto("http://127.0.0.1:5178" + path);
        await web.getByRole("button", { name: `Notificaciones, ${unread} sin leer` }).click();
        const rows = web.getByRole("dialog", { name: "Notificaciones" }).getByRole("listitem");
        await expect(rows).toHaveCount(unread);
        if (mode === "patient") {
          await expect(rows.getByRole("button", { name: "Confirmar revisión" })).toHaveCount(0);
        } else {
          for (let remaining = unread; remaining > 0; remaining--) {
            const confirm = rows.getByRole("button", { name: "Confirmar revisión" });
            await expect(confirm).toHaveCount(remaining);
            await confirm.first().click();
          }
          await expect(rows.filter({ hasText: "Revisada ·" })).toHaveCount(3);
          assert.deepEqual(await tick(second, 105), { status: "stopped" });
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    server.kill();
    await exited;
    await auth.deleteUser(admin);
  }
});
