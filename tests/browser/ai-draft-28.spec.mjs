import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "../helpers/privacy17-fixtures.mjs";
import { adminApps, adminFirestore } from "../helpers/admin-sdk.mjs";
import { httpCall } from "../helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { applySessionBudget } = require("../../functions/src/lumis/sessionBudget");
const enabled = process.env.VITE_ENABLE_AI_DRAFT_28_QA === "true";
const currentDiary = /13\/8\/2026|14\/8\/2026/;

async function signIn(page) {
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("psicofound-active-mode", "patient"));
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(accounts.B.uid + "@example.test");
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/registro-emocional");
}

async function chooseDiary(page, title = currentDiary) {
  await page.getByRole("combobox", { name: "Diario de la terapia" }).locator("..").click();
  await page.getByRole("option", { name: title }).click();
}

function latch() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test("patient can create, resume, discard and revoke the private simulated draft", async ({ page }) => {
  test.setTimeout(120_000);
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  await db.doc("terapias/b-active").update({ fechaCreacion: "2026-08-14" });
  const requests = [];
  const late = latch();
  try {
    page.on("request", request => {
      if (request.method() === "POST" && request.url().endsWith("/manageAiDraft28")) {
        requests.push(request.postDataJSON().data);
      }
    });
    await signIn(page);
    await chooseDiary(page);
    await expect(page.getByText("QA-DIARIO-ACTUAL").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Borrador privado" })).toHaveCount(0);
    await page.getByRole("button", { name: "Autorizar contexto IA", exact: true }).click();
    await page.getByRole("button", { name: "Confirmar permiso de contexto IA" }).click();
    await expect(page.getByText("Contexto IA autorizado", { exact: true })).toBeVisible();

    if (!enabled) {
      await expect(page.getByRole("heading", { name: "Borrador privado" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Agregar registro", exact: true })).toBeEnabled();
      expect(requests).toEqual([]);
      return;
    }

    const create = () => page.getByRole("button", { name: "Crear borrador", exact: true }).click();
    const resume = () => page.getByRole("button", { name: "Retomar borrador", exact: true }).click();
    const send = page.getByRole("button", { name: "Enviar y guardar en borrador", exact: true });
    const input = page.getByRole("textbox", { name: "Mensaje de prueba" });
    const messages = page.getByRole("list", { name: "Conversación del borrador" });
    await create();
    await expect(page.getByText(/Disponible hasta/)).toBeVisible();
    await page.getByRole("button", { name: "¿Cómo describo un día difícil?", exact: true }).click();
    await expect(input).toHaveValue("¿Cómo describo un día difícil?");
    const question = "¿Cómo describo un día difícil?";
    await send.dblclick();
    await expect(messages.getByText(question, { exact: true })).toHaveCount(1);
    await expect(messages.getByText("Pregunta ficticia con contexto autorizado.")).toBeVisible();
    expect(requests.filter(request => request.action === "append")).toHaveLength(1);

    await page.reload();
    await chooseDiary(page);
    await expect(page.getByText(question, { exact: true })).toHaveCount(0);
    await resume();
    await expect(messages.getByText(question, { exact: true })).toBeVisible();
    await chooseDiary(page, /31\/1\/2026|1\/2\/2026/);
    await expect(page.getByText("Contexto IA desactivado", { exact: true })).toBeVisible();
    await expect(messages).toHaveCount(0);
    await chooseDiary(page);
    await resume();
    await expect(messages.getByText(question, { exact: true })).toBeVisible();

    const now = await httpCall("B", "manageAiDraft28", { action: "resume", therapyId: "b-active" });
    await httpCall("B", "manageAiDraft28", {
      action: "append", therapyId: "b-active", draftId: now.draftId, version: now.version,
      operationId: "alternate-tab-28-draft", text: "Cambio sintético desde otra vista",
    });
    await input.fill("Intento con versión anterior");
    await send.click();
    await expect(page.getByText(/El borrador cambió/)).toBeVisible();
    await expect(messages).toHaveCount(0);
    await page.getByRole("button", { name: "Reintentar", exact: true }).click();
    await resume();
    await expect(messages.getByText("Cambio sintético desde otra vista")).toBeVisible();
    await expect(messages.getByText("Intento con versión anterior")).toHaveCount(0);

    await page.getByRole("button", { name: "Descartar borrador", exact: true }).click();
    await page.getByRole("dialog", { name: "¿Descartar el borrador?" }).getByRole("button", { name: "Cancelar" }).click();
    await expect(messages.getByText(question, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Descartar borrador", exact: true }).click();
    await page.getByRole("button", { name: "Confirmar descarte", exact: true }).click();
    await expect(page.getByText("Borrador descartado.", { exact: true })).toBeVisible();
    await expect(messages).toHaveCount(0);

    await create();
    await input.fill("Primer texto del segundo borrador");
    await send.click();
    await expect(messages.getByText("Primer texto del segundo borrador")).toBeVisible();

    const reached = latch();
    const delivered = latch();
    await page.route("**/manageAiDraft28", async route => {
      const value = route.request().method() === "POST" && route.request().postDataJSON()?.data;
      if (value?.text !== "Respuesta de red retrasada") return route.continue();
      try {
        const response = await route.fetch();
        reached.resolve();
        await late.promise;
        await route.fulfill({ response }).catch(() => {});
      } finally { delivered.resolve(); }
    });
    await input.fill("Respuesta de red retrasada");
    await send.click();
    await reached.promise;
    await expect(messages).toHaveCount(0);
    await page.getByRole("button", { name: "Retirar permiso de contexto IA" }).click();
    await expect(page.getByText("Contexto IA desactivado", { exact: true })).toBeVisible();
    late.resolve();
    await delivered.promise;
    await expect(page.getByRole("heading", { name: "Borrador privado" })).toHaveCount(0);
    await expect(page.getByText("Primer texto del segundo borrador")).toHaveCount(0);
    await expect(page.getByText("Respuesta de red retrasada")).toHaveCount(0);
    expect((await db.doc("therapy_ai_drafts_qa/b-active").get()).get("turns")).toBeUndefined();

    await chooseDiary(page, /finalizado/);
    await expect(page.getByText("Historial de esta terapia · solo lectura")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Borrador privado" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    late.resolve();
    await adminApps.deleteApp(app);
  }
});

test("Lumis exhaustion keeps the manual diary available", async ({ page }) => {
  test.skip(!enabled || process.env.ENABLE_AI_DRAFT_LUMIS_28_QA !== "true");
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const therapyId = "b-active";
  const sessionId = "metered-browser-session";
  try {
    await db.doc(`terapias/${therapyId}`).update({ fechaCreacion: "2026-08-14" });
    await db.doc(`citas/${sessionId}`).set({
      pacienteUid: accounts.B.uid, terapiaId: therapyId, estado: "confirmada", paymentStatus: "confirmed",
    });
    await applySessionBudget(app, { therapyId, sessionId, kind: "confirmed", confirmationOrder: 1 });
    await httpCall("B", "manageAiContextConsent28", { therapyId, action: "grant", revision: 0, confirm: true });
    await signIn(page);
    await chooseDiary(page);
    await page.getByRole("button", { name: "Crear borrador", exact: true }).click();
    await page.getByRole("textbox", { name: "Mensaje de prueba" }).fill("Mensaje metido en el presupuesto");
    await page.getByRole("button", { name: "Enviar y guardar en borrador", exact: true }).click();
    await expect(page.getByText("Turno guardado en el borrador.")).toBeVisible();
    const balance = db.doc(`therapy_lumis_qa/${therapyId}`);
    expect((await balance.get()).get("remainingBudgetMicros")).toBeLessThan(2_000_000);
    await balance.update({ remainingBudgetMicros: 1 });
    await page.getByRole("textbox", { name: "Mensaje de prueba" }).fill("Mensaje sin saldo");
    await page.getByRole("button", { name: "Enviar y guardar en borrador", exact: true }).click();
    await expect(page.getByText(/No quedan suficientes Lumis/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Agregar registro", exact: true })).toBeEnabled();
    expect((await db.collection("lumis_usage_qa").get()).size).toBe(1);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("crisis fallback displays human support without balance or ledger use", async ({ page }) => {
  test.skip(!enabled || process.env.ENABLE_AI_DRAFT_CRISIS_28_QA !== "true");
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const therapyId = "b-active";
  const crisisText = "Pienso quitarme la vida";
  try {
    await db.doc(`terapias/${therapyId}`).update({ fechaCreacion: "2026-08-14" });
    await httpCall("B", "manageAiContextConsent28", { therapyId, action: "grant", revision: 0, confirm: true });
    const call = (action, data = {}) => httpCall("B", "manageAiDraft28", { therapyId, action, ...data });
    const { generation, consentRevision } = await call("resume");
    const { draftId } = await call("create", { generation, consentRevision, operationId: "crisis-browser-open" });
    expect((await call("append", {
      draftId, version: 0, text: crisisText, operationId: "crisis-browser-first",
    })).state).toBe("saved");
    await db.doc(`therapy_lumis_qa/${therapyId}/crisis/${draftId}`).update({ remainingBudgetMicros: 0 });
    await signIn(page);
    await chooseDiary(page);
    await page.getByRole("button", { name: "Retomar borrador", exact: true }).click();
    await page.getByRole("textbox", { name: "Mensaje de prueba" }).fill(crisisText);
    await page.getByRole("button", { name: "Enviar y guardar en borrador", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "servicios de emergencia de tu localidad" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Agregar registro", exact: true })).toBeEnabled();
    expect((await db.collection("lumis_usage_qa").get()).size).toBe(1);
    expect((await call("resume")).turns).toHaveLength(1);
  } finally {
    await adminApps.deleteApp(app);
  }
});
