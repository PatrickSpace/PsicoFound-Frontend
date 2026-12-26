import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { adminQaOrigin, adminQaUrl } from "../helpers/admin-qa-origin.mjs";
import { httpCall, seedPatient } from "../helpers/patient-http.mjs";

const enabled = process.env.VITE_ENABLE_APPOINTMENT_CLOSURE_23_QA === "true";
const endpoint = "/manageAppointmentClosure23";
const id = "closure-browser";
let db;

test.skip(!adminQaOrigin, "Requires both local frontends and shared emulators.");

test.beforeEach(async ({ context }) => {
  assert.equal(process.env.GCLOUD_PROJECT, "demo-lurems-followup");
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8080");
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  await context.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
  db = adminFirestore.getFirestore(await seedPatient());
});

async function seedCita(modalidad = "Remoto") {
  const start = Date.now() - 60_000;
  const cita = { id, citaId: id, terapiaId: "b-active", pacienteUid: accounts.B.uid,
    terapeutaId: "therapist-a", estado: "confirmada", modalidad, version: 1,
    startAtIso: new Date(start).toISOString(), ubicacion: "Cita sintética de cierre", paymentOperationId: id };
  const batch = db.batch();
  batch.set(db.doc(`citas/${id}`), cita);
  batch.update(db.doc("terapias/b-active"), { citas: adminFirestore.FieldValue.arrayUnion(cita) });
  batch.set(db.doc(`payment_operations/${id}`), {
    appointmentId: id, therapyId: "b-active", reference: id, status: "confirmed", amountMinor: 500,
    currency: "PEN", patientUid: accounts.B.uid, therapistId: "therapist-a",
  });
  batch.set(db.doc(`professional_obligations/${id}`), {
    operationId: id, appointmentId: id, therapistId: "therapist-a", status: "pending",
    pendingMinor: 500, calculatedMinor: 500, currency: "PEN",
  });
  await batch.commit();
  if (enabled) {
    await Promise.all([["A", "psychologist"], ["B", "patient"]].map(([who, mode]) =>
      httpCall(who, "manageAppointmentPresence23", {
        appointmentId: id, mode, action: "present", expectedStartAtMs: start,
      })));
  }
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

async function logout(page) {
  await page.goto("/configuracion");
  await page.getByRole("button", { name: "Cerrar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
}

async function adminOperation(context) {
  const page = await context.newPage();
  await page.goto(adminQaUrl(`/admin/conciliacion?operation=${id}`));
  await page.locator("#email").fill("review-admin@example.test");
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Conciliación y transferencias" })).toBeVisible();
  return page;
}

const dialog = page => page.getByRole("dialog", { name: "Cierre de sesión" });
const closureButton = container => container.getByRole("button", { name: "Cierre de sesión", exact: true });
const card = page => page.locator(`[data-care-appointment-id="${id}"]`);
const assigned = page => page.getByRole("row").filter({ hasText: "confirmada" });
const closureDoc = () => db.doc(`appointment_closure_23_qa/${id}`);

test("linked roles decide closure and Admin shows the corresponding outcome", async ({ page, context }, info) => {
  test.skip(!enabled);
  const dispute = info.project.name === "mobile";
  await seedCita(dispute ? "Presencial" : "Remoto");
  await login(page, "psychologist", accounts.A.uid, "/psicologo/sesiones");
  let writes = 0;
  page.on("request", call => {
    if (call.url().endsWith(endpoint) && call.method() === "POST" && call.postDataJSON().data.action === "declare") writes++;
  });
  await closureButton(assigned(page)).click();
  const declare = dialog(page).getByRole("button", { name: "Declarar concluida", exact: true });
  await expect(declare).toBeEnabled();
  await declare.evaluate(button => { button.click(); button.click(); });
  await expect(dialog(page)).toContainText("Cierre pendiente de confirmación");
  expect(writes).toBe(1);
  expect((await db.doc(`citas/${id}`).get()).get("estado")).toBe("confirmada");

  const operator = await adminOperation(context);
  const panel = operator.getByRole("dialog");
  await expect(panel).toContainText("Cierre pendiente de confirmación");
  await expect(panel).toContainText("Liquidación retenida");
  await expect(panel.getByRole("button", { name: "Registrar transferencia realizada" })).toHaveCount(0);

  await logout(page);
  await login(page, "patient", accounts.B.uid, "/sesiones?therapyId=b-active");
  await expect(page.getByRole("button", { name: "Agendar", exact: true })).toBeDisabled();
  await closureButton(card(page)).click();
  await expect(dialog(page)).toContainText("Plazo de respuesta hasta");
  await expect(dialog(page)).toContainText("Las otras terapias se pueden gestionar por separado");
  await dialog(page).getByRole("button", { name: dispute ? "Presentar reclamo" : "Confirmar sesión", exact: true }).click();
  await expect(dialog(page)).toContainText(dispute ? "El reclamo quedó registrado" : "La sesión quedó confirmada");
  await expect(dialog(page).getByRole("button", { name: "Confirmar sesión", exact: true })).toHaveCount(0);
  const result = (await closureDoc().get()).data();
  expect(result.state).toBe(dispute ? "review_required" : "eligible");
  expect(result.deadlineAtMs - result.closedAtMs).toBe(48 * 60 * 60_000);
  await dialog(page).getByRole("button", { name: "Cerrar", exact: true }).click();
  const schedule = page.getByRole("button", { name: "Agendar", exact: true });
  if (dispute) await expect(schedule).toBeDisabled();
  else await expect(schedule).toBeEnabled();
  await panel.getByRole("button", { name: "Actualizar cierre", exact: true }).click();
  await expect(panel).toContainText(dispute ? "Requiere revisión · Reclamo del paciente" : "Liquidación elegible en QA");
  await expect(panel.getByRole("button", { name: "Registrar transferencia realizada" })).toHaveCount(0);
  expect((await db.collection("professional_transfers").get()).empty).toBe(true);
  expect((await db.collection("therapy_lumis_qa").get()).empty).toBe(true);
});

test("out-of-scope appointments and revocation remove closure actions", async ({ page }) => {
  test.skip(!enabled);
  await seedCita();
  await httpCall("A", "manageAppointmentClosure23", {
    appointmentId: id, mode: "psychologist", action: "declare", expectedVersion: 1,
  });
  await assert.rejects(httpCall("C", "manageAppointmentClosure23", {
    appointmentId: id, mode: "patient", action: "status",
  }), { code: "permission-denied" });
  await db.doc("terapias/b-other").update({ estado: "activo" });
  await login(page, "patient", accounts.B.uid, "/sesiones?therapyId=b-other");
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Agendar", exact: true })).toBeEnabled();
  await page.goto("/sesiones?therapyId=b-active");
  await closureButton(card(page)).click();
  await expect(dialog(page).getByRole("button", { name: "Confirmar sesión" })).toBeEnabled();
  await db.doc("privacy_17_patients/patient-b/blocked/therapist-a").set({ blocked: true });
  await expect(dialog(page)).toContainText("El cierre de esta cita ya no está disponible");
  await expect(dialog(page)).not.toContainText("Plazo de respuesta hasta");
  await expect(dialog(page).getByRole("button", { name: "Confirmar sesión" })).toHaveCount(0);
  expect((await closureDoc().get()).get("patientDecision")).toBeNull();
});

test("flag off preserves both roles and the prior Admin context", async ({ page, context }) => {
  test.skip(enabled);
  await seedCita();
  const requests = [];
  context.on("request", call => { if (call.url().endsWith(endpoint)) requests.push(call.url()); });
  await login(page, "patient", accounts.B.uid, "/sesiones?therapyId=b-active");
  await expect(card(page)).toBeVisible();
  await expect(closureButton(card(page))).toHaveCount(0);
  await logout(page);
  await login(page, "psychologist", accounts.A.uid, "/psicologo/sesiones");
  await expect(assigned(page).getByRole("button", { name: "Marcar como realizada", exact: true })).toBeEnabled();
  await expect(closureButton(assigned(page))).toHaveCount(0);
  const operator = await adminOperation(context);
  const panel = operator.getByRole("dialog");
  await expect(panel).toContainText("Liquidación en espera del cierre");
  await expect(panel.getByRole("button", { name: "Actualizar cierre" })).toHaveCount(0);
  expect(requests).toEqual([]);
});
