import assert from "node:assert/strict";
import { test, expect } from "@playwright/test";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { httpCall, seedPatient } from "../helpers/patient-http.mjs";

const enabled = process.env.VITE_ENABLE_CASE_34_QA === "true";
const endpoint = "manageCase34Qa";

async function login(page, account, mode) {
  await page.goto("/login");
  await page.evaluate((value) => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(accounts[account].uid + "@example.test");
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(mode === "patient" ? "/dashboard" : "/psicologo/sesiones");
}

test("case center from the navigation in the patient and psychologist profiles", async ({ page, context, browser }, info) => {
  test.skip(process.env.RUN_CASE_CENTER_34_QA !== "true", "Requires both codebases in the shared demo emulators.");
  assert.equal(process.env.GCLOUD_PROJECT, "demo-lurems-followup");
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8189");
  const restrict = (route) => new URL(route.request().url()).hostname === "127.0.0.1"
    ? route.continue() : route.abort();
  await context.route("**/*", restrict);
  const db = adminFirestore.getFirestore(await seedPatient());
  const appointment = "case-ui-" + info.project.name;
  const foreign = appointment + "-foreign";
  for (const [id, therapy, therapist] of [
    [appointment, "b-active", "therapist-a"], [foreign, "b-other", "therapist-d"],
  ]) {
    await db.doc(`citas/${id}`).set({ terapiaId: therapy, terapeutaId: therapist, pacienteUid: accounts.B.uid });
  }

  const requests = [];
  page.on("request", (request) => {
    if (request.url().includes(endpoint)) requests.push(request.url());
  });
  await login(page, "B", "patient");
  const nav = (tab) => tab.getByRole("link", { name: "Centro de casos" });
  if (!enabled) {
    await expect(nav(page)).toHaveCount(0);
    await page.goto("/centro-de-casos");
    await expect(page.getByRole("heading", { name: "Centro de casos" })).toHaveCount(0);
    assert.equal(requests.length, 0);
    return;
  }

  const ack = (tab) => tab.getByRole("checkbox", { name: /Confirmo que el texto/ }).check();
  const create = (tab) => tab.getByRole("button", { name: "Crear caso", exact: true }).click();
  await nav(page).click();
  await expect(page.getByRole("heading", { name: "Mis casos" })).toBeVisible();
  await page.getByRole("button", { name: "Nuevo caso" }).click();
  await page.getByRole("combobox", { name: "Categoría" }).locator("..").click();
  await page.getByRole("option", { name: "Asistencia a una cita" }).click();
  await page.getByRole("textbox", { name: "Identificador de cita" }).fill(appointment);
  const patientText = "Solicito revisar mi asistencia.";
  await page.getByLabel("Describe el caso").fill(patientText);
  await ack(page);
  await create(page);
  await expect(page.getByText(patientText, { exact: true })).toBeVisible();
  await expect(page.getByText(/QA-.+ · Recibido/)).toBeVisible();
  await page.getByLabel("Mensaje", { exact: true }).fill("Gracias por revisar.");
  await ack(page);
  await page.getByRole("button", { name: "Enviar mensaje" }).click();
  await expect(page.getByText("Gracias por revisar.", { exact: true })).toHaveCount(1);
  await page.reload();
  await page.getByText("Asistencia a una cita", { exact: true }).first().click();
  await expect(page.getByText(patientText, { exact: true })).toBeVisible();
  const { items } = await httpCall("B", endpoint, { mode: "patient", action: "list" });
  const own = items.find((item) => item.reference?.id === appointment);
  assert.ok(own);
  await assert.rejects(httpCall("A", endpoint, { mode: "psychologist", action: "get", caseId: own.id }),
    { code: "permission-denied" });

  const proContext = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: page.viewportSize(),
    hasTouch: info.project.use.hasTouch, isMobile: info.project.use.isMobile });
  await proContext.route("**/*", restrict);
  try {
    const pro = await proContext.newPage();
    await login(pro, "A", "psychologist");
    await nav(pro).click();
    await expect(pro.getByText(own.code, { exact: false })).toHaveCount(0);
    await pro.getByRole("button", { name: "Nuevo caso" }).click();
    await pro.getByRole("combobox", { name: "Categoría" }).locator("..").click();
    await expect(pro.getByRole("option", { name: "Pago", exact: true })).toHaveCount(0);
    await pro.getByRole("option", { name: "Asistencia a una cita" }).click();
    await pro.getByRole("textbox", { name: "Identificador de cita" }).fill(foreign);
    await pro.getByLabel("Describe el caso").fill("Solicito revisión como profesional.");
    await ack(pro);
    await create(pro);
    await expect(pro.getByText("Este caso o referencia no está disponible para tu perfil.", { exact: true })).toBeVisible();
    await pro.getByRole("textbox", { name: "Identificador de cita" }).fill(appointment);
    await create(pro);
    await expect(pro.getByText("Solicito revisión como profesional.", { exact: true })).toBeVisible();
    await pro.getByLabel("Mensaje", { exact: true }).fill("Quedo atento.");
    await ack(pro);
    await pro.getByRole("button", { name: "Enviar mensaje" }).click();
    await expect(pro.getByText("Quedo atento.", { exact: true })).toBeVisible();
    await expect(pro.getByText(patientText, { exact: true })).toHaveCount(0);
  } finally {
    await proContext.close();
  }
});
