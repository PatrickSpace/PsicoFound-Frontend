import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import assert from "node:assert/strict";
import { httpCall, reserve, seedPatient, seedSlots } from "../helpers/patient-http.mjs";

import { bindDiditFixture, deliver } from "../helpers/didit36-fixtures.mjs";

const require = createRequire(import.meta.url);
const { agendaDate } = require("../../functions/src/appointments/schedulePolicy.mjs");
const enabled = process.env.ENABLE_PATIENT_IDENTITY_36_QA === "true";
const callbackEnabled = process.env.ENABLE_PATIENT_IDENTITY_36_CALLBACK_QA === "true";
const title = "Verifica tu identidad y edad";

async function login(page, who, path) {
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(accounts[who].uid + "@example.test");
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(path);
}

const mock = (age, registry) => {
  const today = agendaDate(new Date());
  return { synthetic: true, documentType: "PE_DNI", authentic: true,
    birthDate: (Number(today.slice(0, 4)) - age) + today.slice(4),
    liveness: true, faceMatch: true, registry };
};

async function seed(context) {
  await context.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1"
    ? route.continue() : route.abort());
  const db = adminFirestore.getFirestore(await seedPatient());
  await db.doc("users/patient-b").update({ identity36NewPatient: true });
  return db.doc("patient_identity_36_fixtures_qa/patient-b");
}

async function consent(page) {
  const start = page.getByRole("button", { name: "Iniciar simulación" });
  await expect(start).toBeDisabled();
  await page.getByRole("checkbox", { name: /Acepto el uso biométrico/ }).check();
  await start.click();
}

test("patient QA identity resumes and returns to the original entry point", async ({ page, context }, info) => {
  test.skip(process.env.RUN_IDENTITY_36_BROWSER_QA !== "true" || callbackEnabled);
  const source = await seed(context);
  const calls = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/managePatientIdentity36")) calls.push(request.method());
  });
  await login(page, "B", "/iniciarencuesta");
  if (!enabled) {
    await expect(page).toHaveURL(/\/iniciarencuesta$/);
    await expect(page.getByRole("heading", { name: title })).toHaveCount(0);
    expect(calls).toHaveLength(0);
    return;
  }
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.locator("input[type=file]")).toHaveCount(0);
  await consent(page);
  await page.getByRole("button", { name: "Ejecutar verificación simulada" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "No pudimos completar el cotejo simulado" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continuar", exact: true })).toHaveCount(0);
  await source.set(mock(18, "match"));
  await page.getByRole("button", { name: "Reintentar verificación" }).click();
  await expect(page.getByText("Identidad verificada.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(page).toHaveURL(/\/iniciarencuesta$/);
  if (info.project.name === "desktop") {
    await assert.rejects(httpCall("review-admin", "managePatientIdentity36", { action: "status" }),
      { code: "permission-denied" });
    const previous = await page.context().browser().newContext({ baseURL: new URL(page.url()).origin });
    try {
      await previous.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1"
        ? route.continue() : route.abort());
      const legacy = await previous.newPage();
      await login(legacy, "C", new URL("/iniciarencuesta", page.url()).href);
      await expect(legacy).toHaveURL(/\/iniciarencuesta$/);
      await expect(legacy.getByRole("heading", { name: title })).toHaveCount(0);
    } finally { await previous.close(); }
  }
});

test("booking entry stays blocked for review or underage mock", async ({ page, context }, info) => {
  test.skip(process.env.RUN_IDENTITY_36_BROWSER_QA !== "true" || !enabled || callbackEnabled);
  const source = await seed(context);
  const isMobile = info.project.name === "mobile";
  await source.set(isMobile ? mock(17, "match") : mock(18, "discrepancy"));
  await login(page, "B", "/elegirterapeuta");
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await consent(page);
  await page.getByRole("button", { name: "Ejecutar verificación simulada" }).click();
  await expect(page.getByRole("status").filter({
    hasText: isMobile ? "aún no cumples 18 años" : "requiere revisión",
  })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continuar", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Ir a ayuda y configuración" })).toBeVisible();
  await page.goto("/elegirterapeuta");
  await expect(page).toHaveURL(/\/onboarding\/identidad/);
});

test("patient consent and signed callback unlock survey and reservation", async ({ page, context }) => {
  test.skip(process.env.RUN_IDENTITY_36_BROWSER_QA !== "true" || !enabled || !callbackEnabled);
  const source = await seed(context);
  const db = source.firestore;
  await seedSlots(db);
  await login(page, "B", "/iniciarencuesta");
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  const identityRequired = {
    code: "failed-precondition", details: { reason: "patient_identity_required" },
  };
  await assert.rejects(reserve(), identityRequired);
  await consent(page);
  const refresh = page.getByRole("button", { name: "Consultar resultado" });
  await expect(refresh).toBeVisible();
  const status = () => httpCall("B", "managePatientIdentity36", { action: "status" });
  const pending = await status();
  assert.equal(pending.canContinue, false);
  const { event } = await bindDiditFixture(db, pending.reference);
  assert.equal(await deliver(event), 204);
  await refresh.click();
  await expect(page.getByText("Identidad verificada.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
  await expect(page).toHaveURL(/\/iniciarencuesta$/);
  assert.ok((await httpCall("B", "startProfileChatConversation", {})).sessionId);
  assert.ok(await reserve("review-ten", "identity36-verified"));

  await page.goto("/onboarding/identidad");
  await page.getByRole("button", { name: "Retirar consentimiento" }).click();
  await page.getByRole("button", { name: "Confirmar retiro" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Retiraste el consentimiento" })).toBeVisible();
  assert.equal(await deliver(event), 204);
  assert.equal((await status()).status, "revoked");
  await assert.rejects(reserve("review-fourteen", "identity36-revoked"), identityRequired);
});
