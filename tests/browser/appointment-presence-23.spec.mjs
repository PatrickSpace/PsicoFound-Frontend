import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { adminQaOrigin, adminQaUrl } from "../helpers/admin-qa-origin.mjs";
import { httpCall, seedPatient } from "../helpers/patient-http.mjs";

const enabled = process.env.VITE_ENABLE_APPOINTMENT_PRESENCE_23_QA === "true";
const callable = "**/manageAppointmentPresence23";
let db;

test.skip(!adminQaOrigin, "Requires the local Admin frontend and shared demo emulators. Set LUREMS_ADMIN_QA_ORIGIN.");

test.beforeEach(async ({ context }) => {
  assert.equal(process.env.GCLOUD_PROJECT, "demo-lurems-followup");
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  await context.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
  db = adminFirestore.getFirestore(await seedPatient());
});

async function seedAppointment(id, start, modality) {
  const booking = {
    id, citaId: id, terapiaId: "b-active", pacienteUid: accounts.B.uid,
    terapeutaId: "therapist-a", estado: "confirmada", modalidad: modality,
    startAtIso: new Date(start).toISOString(), timeZone: "America/Lima",
    ubicacion: `Lugar sintético ${id}`, paymentOperationId: id,
  };
  const batch = db.batch();
  batch.set(db.doc(`citas/${id}`), booking);
  batch.update(db.doc("terapias/b-active"), { citas: adminFirestore.FieldValue.arrayUnion(booking) });
  batch.set(db.doc(`payment_operations/${id}`), {
    appointmentId: id, therapyId: "b-active", reference: id, status: "confirmed",
    currency: "PEN", amountMinor: 500, patientUid: accounts.B.uid, therapistId: "therapist-a",
  });
  batch.set(db.doc(`professional_obligations/${id}`), {
    operationId: id, appointmentId: id, therapistId: "therapist-a",
    status: "pending", pendingMinor: 500, calculatedMinor: 500, currency: "PEN",
  });
  await batch.commit();
  return db.doc(`appointment_presence_23_qa/${id}/windows/${start}`);
}

async function login(page, mode, uid, path) {
  await page.goto("/login");
  await page.evaluate(value => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(`${uid}@example.test`);
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(path);
}

async function openAdminOperation(page, id) {
  await page.goto(adminQaUrl(`/admin/conciliacion?operation=${id}`));
  await page.locator("#email").fill("review-admin@example.test");
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Conciliación y transferencias" })).toBeVisible();
}

const dialog = page => page.getByRole("dialog", { name: "Registro de presencia" });
const patientCard = (page, id) => page.locator(`[data-care-appointment-id="${id}"]`);

test("patient and psychologist register only their own presence; Admin sees the resulting hold", async ({ page, context }, info) => {
  test.skip(!enabled);
  const start = Date.now() - 60_000;
  const modality = info.project.name === "mobile" ? "Presencial" : "Remoto";
  const otherModality = modality === "Remoto" ? "Presencial" : "Remoto";
  const record = await seedAppointment("current-presence", start, modality);
  const future = Date.now() + 5 * 60_000;
  await seedAppointment("future-presence", future, otherModality);
  await seedAppointment("past-presence", Date.now() - 20 * 60_000, otherModality);

  await login(page, "patient", accounts.B.uid, "/sesiones");
  await patientCard(page, "future-presence").getByRole("button", { name: "Presencia", exact: true }).click();
  await expect(dialog(page)).toContainText("Espera hasta la hora prevista");
  await expect(dialog(page).getByRole("button", { name: "Estoy presente" })).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Cerrar", exact: true }).click();
  await patientCard(page, "past-presence").getByRole("button", { name: "Presencia", exact: true }).click();
  await expect(dialog(page)).toContainText("El plazo para registrar tu presencia terminó");
  await dialog(page).getByRole("button", { name: "Cerrar", exact: true }).click();

  let writes = 0;
  page.on("request", request => {
    if (request.url().endsWith("/manageAppointmentPresence23") &&
        request.method() === "POST" && request.postDataJSON()?.data.action === "present") writes++;
  });
  await patientCard(page, "current-presence").getByRole("button", { name: "Presencia", exact: true }).click();
  const button = dialog(page).getByRole("button", { name: "Estoy presente", exact: true });
  await button.evaluate(element => { element.click(); element.click(); });
  await expect(dialog(page)).toContainText("Tu presencia quedó registrada");
  expect(writes).toBe(1);
  const patientRecord = (await record.get()).get("patient.recordedAt").toMillis();
  await page.reload();
  await patientCard(page, "current-presence").getByRole("button", { name: "Presencia", exact: true }).click();
  await expect(dialog(page)).toContainText("Tu presencia quedó registrada");
  expect((await record.get()).get("patient.recordedAt").toMillis()).toBe(patientRecord);

  const operator = await context.newPage();
  await openAdminOperation(operator, "past-presence");
  const operation = operator.getByRole("dialog");
  await expect(operation).toContainText("Requiere revisión · Sin registros de presencia");
  await expect(operation.getByRole("button", { name: "Registrar transferencia realizada" })).toHaveCount(0);

  await page.goto("/configuracion");
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await login(page, "psychologist", accounts.A.uid, "/psicologo/sesiones");
  const row = page.getByRole("row").filter({ hasText: modality }).filter({ hasText: "confirmada" });
  await row.getByRole("button", { name: "Presencia", exact: true }).click();
  await expect(dialog(page)).toContainText("Ya puedes registrar tu presencia");
  await dialog(page).getByRole("button", { name: "Estoy presente", exact: true }).click();
  await expect(dialog(page)).toContainText("Tu presencia quedó registrada");
  expect((await record.get()).get("psychologist.recordedAt").toMillis()).toBeGreaterThanOrEqual(start);
  expect((await db.doc("citas/current-presence").get()).get("estado")).toBe("confirmada");

  await operator.goto(new URL("/admin/conciliacion?operation=current-presence", adminQaOrigin).href);
  await expect(operation).toContainText("Ambos participantes registraron su presencia");
  await expect(operation).toContainText("Liquidación en espera");
  await expect(operation.getByRole("button", { name: "Registrar transferencia realizada" })).toHaveCount(0);
});

test("revocation, navigation and unauthorized roles discard presence access", async ({ page }) => {
  test.skip(!enabled);
  const start = Date.now() - 60_000;
  const record = await seedAppointment("private-presence", start, "Presencial");
  const data = { appointmentId: "private-presence", mode: "patient", action: "status" };
  await assert.rejects(httpCall("C", "manageAppointmentPresence23", data), { code: "permission-denied" });
  await assert.rejects(httpCall("D", "manageAppointmentPresence23", { ...data, mode: "psychologist" }),
    { code: "permission-denied" });
  await login(page, "patient", accounts.B.uid, "/sesiones");
  const trigger = patientCard(page, "private-presence").getByRole("button", { name: "Presencia", exact: true });
  await trigger.click();
  await expect(dialog(page)).toContainText("Ya puedes registrar tu presencia");
  await page.route(callable, route => route.abort(), { times: 1 });
  await dialog(page).getByRole("button", { name: "Estoy presente", exact: true }).click();
  await expect(dialog(page)).toContainText("No pudimos consultar el registro");
  await dialog(page).getByRole("button", { name: "Actualizar", exact: true }).click();
  await expect(dialog(page)).toContainText("Ya puedes registrar tu presencia");
  await db.doc("privacy_17_patients/patient-b/blocked/therapist-a").set({ blocked: true });
  await expect(dialog(page)).toContainText("El registro de presencia ya no está disponible");
  await expect(dialog(page).getByRole("button", { name: "Estoy presente" })).toHaveCount(0);
  expect((await record.get()).exists).toBe(false);
  await page.goto("/dashboard");
  await expect(dialog(page)).toHaveCount(0);
  await page.goto("/sesiones?therapyId=a-personal");
  await expect(page.getByRole("button", { name: "Presencia", exact: true })).toHaveCount(0);
});

test("flag off keeps the prior sessions and Admin UI without presence calls", async ({ page, context }) => {
  test.skip(enabled);
  await seedAppointment("disabled-presence", Date.now() - 30_000, "Presencial");
  const presenceRequests = [];
  context.on("request", request => {
    if (request.url().endsWith("/manageAppointmentPresence23")) presenceRequests.push(request.url());
  });
  await login(page, "patient", accounts.B.uid, "/sesiones");
  await expect(patientCard(page, "disabled-presence")).toBeVisible();
  await expect(page.getByRole("button", { name: "Presencia", exact: true })).toHaveCount(0);
  const operator = await context.newPage();
  await openAdminOperation(operator, "disabled-presence");
  await expect(operator.getByRole("dialog").getByRole("button", { name: "Registrar transferencia realizada" })).toBeVisible();
  await expect(operator.getByText("Liquidación en espera", { exact: false })).toHaveCount(0);
  await operator.close();
  await page.goto("/configuracion");
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  await login(page, "psychologist", accounts.A.uid, "/psicologo/sesiones");
  const appointment = page.getByRole("row").filter({ hasText: "confirmada" });
  await expect(appointment).toContainText("Presencial");
  await expect(appointment.getByRole("button", { name: "Presencia", exact: true })).toHaveCount(0);
  expect(presenceRequests).toEqual([]);
});
