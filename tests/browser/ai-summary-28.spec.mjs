import { expect, test } from "@playwright/test";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "../helpers/privacy17-fixtures.mjs";
import { adminApps, adminFirestore } from "../helpers/admin-sdk.mjs";
import { httpCall } from "../helpers/patient-http.mjs";

const enabled = process.env.VITE_ENABLE_AI_SUMMARY_28_QA === "true";
const contextOn = process.env.VITE_ENABLE_AI_CONTEXT_28_QA === "true";
const featured = /13\/8\/2026|14\/8\/2026/;
const therapyId = "b-active";
const button = (page, name) => page.getByRole("button", { name, exact: true });
const summaryHeading = page => page.getByRole("heading", { name: "Ficha emocional", exact: true });
const note = page => page.getByRole("textbox", { name: "Notas de la ficha (opcional)" });
const api = (action, data = {}, who = "B") =>
  httpCall(who, "manageAiSummary28", { therapyId, action, ...data });

function latch() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function signIn(page, who = "B", mode = "patient") {
  await page.goto("/login");
  await page.evaluate(value => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(accounts[who].uid + "@example.test");
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await button(page, "Iniciar Sesión").click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/registro-emocional");
}

async function select(page, title = featured) {
  await page.getByRole("combobox", { name: "Diario de la terapia" }).locator("..").click();
  await page.getByRole("option", { name: title }).click();
}

async function grant(page) {
  await button(page, "Autorizar contexto IA").click();
  await button(page, "Confirmar permiso de contexto IA").click();
  await expect(page.getByText("Contexto IA autorizado", { exact: true })).toBeVisible();
}

async function patient(page, app) {
  await adminFirestore.getFirestore(app).doc("terapias/b-active").update({ fechaCreacion: "2026-08-14" });
  await signIn(page);
  await select(page);
  await expect(page.getByText("QA-DIARIO-ACTUAL").first()).toBeVisible();
}

async function finish(page) {
  await button(page, "Terminar y preparar ficha").click();
  await expect(summaryHeading(page)).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Emoción", exact: true })).toBeVisible();
}

test("patient reviews and confirms a private summary even after a conflict and lost receipt", async ({ page }) => {
  test.skip(!enabled);
  test.setTimeout(120_000);
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  const confirmationRequests = [];
  try {
    await patient(page, app);
    await expect(button(page, "Terminar y preparar ficha")).toHaveCount(0);
    await grant(page);
    await button(page, "Crear borrador").click();
    await page.getByRole("textbox", { name: "Mensaje de prueba" }).fill("Conversación sintética privada");
    await button(page, "Enviar y guardar en borrador").click();
    await expect(page.getByText("Conversación sintética privada", { exact: true })).toBeVisible();
    await page.reload();
    await select(page);
    await button(page, "Retomar borrador").click();
    await finish(page);
    await expect(page.getByText("Conversación sintética privada", { exact: true })).toHaveCount(0);
    await expect(summaryHeading(page)).toBeFocused();
    await expect(page.getByText(/seguirán siendo privadas/)).toBeVisible();
    const { draftId, version } = await httpCall("B", "manageAiDraft28", { therapyId, action: "resume" });
    const preview = await api("prepare", { draftId, draftVersion: version });
    await expect.poll(async () => (await db.collection("therapy_ai_summaries_qa").get()).size).toBe(0);

    await page.getByRole("textbox", { name: "Emoción", exact: true }).fill("Calma QA");
    await page.getByRole("spinbutton", { name: "Intensidad (1 a 10)" }).fill("7");
    await note(page).fill("Mis correcciones sintéticas");
    await api("edit", {
      draftId, draftVersion: version, previewId: preview.previewId, revision: preview.revision,
      emotion: "Versión de otra sesión", intensity: 3, notes: "Cambios externos QA",
      operationId: "summary-other-session-qa",
    });
    await button(page, "Revisar y guardar ficha").click();
    await expect(page.getByRole("dialog", { name: "¿Guardar esta ficha?" })).toContainText("Calma QA · 7/10");
    await button(page, "Confirmar guardado").click();
    await expect(page.getByText(/La ficha cambió/)).toBeVisible();
    await expect(note(page)).toHaveValue("Cambios externos QA");
    await button(page, "Recuperar mis cambios").click();
    await expect(note(page)).toHaveValue("Mis correcciones sintéticas");

    await page.route("**/manageAiSummary28", async route => {
      const data = route.request().method() === "POST" && route.request().postDataJSON()?.data;
      if (data?.action !== "confirm") return route.continue();
      confirmationRequests.push(data);
      if (confirmationRequests.length !== 1) return route.continue();
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    });
    await button(page, "Revisar y guardar ficha").click();
    await button(page, "Cancelar").click();
    expect(confirmationRequests).toHaveLength(0);
    await expect(note(page)).toHaveValue("Mis correcciones sintéticas");
    await button(page, "Revisar y guardar ficha").click();
    await button(page, "Confirmar guardado").dblclick();
    await expect(page.getByText(/No pudimos comprobar el cambio/)).toBeVisible();
    expect(confirmationRequests).toHaveLength(1);
    await button(page, "Reintentar último cambio").click();
    await expect(page.getByText(/Ficha guardada/)).toBeVisible();
    expect(confirmationRequests).toHaveLength(2);
    expect(confirmationRequests[1]).toEqual(confirmationRequests[0]);
    expect((await db.collection("therapy_ai_summaries_qa").get()).size).toBe(1);
    expect((await api("read", { summaryId: draftId })).notes).toBe("Mis correcciones sintéticas");
    await expect(api("read", { summaryId: draftId }, "A")).rejects.toMatchObject({ code: "permission-denied" });
    await expect(summaryHeading(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /compartir ficha/i })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("discard, therapy change and revoked consent hide the preview and late responses", async ({ page }) => {
  test.skip(!enabled);
  test.setTimeout(120_000);
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  const late = latch();
  try {
    await patient(page, app);
    await grant(page);
    await button(page, "Crear borrador").click();
    await finish(page);
    await note(page).fill("Texto sin confirmar");
    await button(page, "Volver a la conversación").click();
    await button(page, "Cancelar").click();
    await expect(note(page)).toHaveValue("Texto sin confirmar");
    await button(page, "Descartar ficha").click();
    await button(page, "Confirmar descarte de ficha").click();
    await expect(page.getByText(/Ficha descartada/)).toBeVisible();
    await finish(page);
    await expect(note(page)).toHaveValue("");
    await select(page, /31\/1\/2026|1\/2\/2026/);
    await expect(summaryHeading(page)).toHaveCount(0);
    await select(page);
    await button(page, "Retomar borrador").click();
    await finish(page);
    await note(page).fill("Se retira el permiso mientras se edita");

    const reached = latch();
    const delivered = latch();
    let edited = false;
    await page.route("**/manageAiSummary28", async route => {
      const data = route.request().method() === "POST" && route.request().postDataJSON()?.data;
      if (data?.action !== "edit") {
        if (data?.action === "confirm") edited = true;
        return route.continue();
      }
      try {
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        reached.resolve();
        await late.promise;
        await route.fulfill({ response }).catch(() => {});
      } finally { delivered.resolve(); }
    });
    await button(page, "Revisar y guardar ficha").click();
    await button(page, "Confirmar guardado").click();
    await reached.promise;
    await button(page, "Retirar permiso de contexto IA").click();
    await expect(page.getByText("Contexto IA desactivado", { exact: true })).toBeVisible();
    late.resolve();
    await delivered.promise;
    expect(edited).toBe(false);
    await expect(summaryHeading(page)).toHaveCount(0);
    await expect(page.getByText("Se retira el permiso mientras se edita")).toHaveCount(0);
    expect((await db.collection("therapy_ai_summaries_qa").get()).empty).toBe(true);
    await grant(page);
    await expect(button(page, "Crear borrador")).toBeVisible();
    await expect(button(page, "Retomar borrador")).toHaveCount(0);
    await select(page, /finalizado/);
    await expect(page.getByText("Historial de esta terapia · solo lectura")).toBeVisible();
    await expect(button(page, "Terminar y preparar ficha")).toHaveCount(0);
  } finally {
    late.resolve();
    await adminApps.deleteApp(app);
  }
});

test("summary flag off keeps the manual diary and sends no summary requests", async ({ page }) => {
  test.skip(enabled);
  const app = await seedPrivacy17({ currentShared: false });
  const requests = [];
  page.on("request", request => {
    if (/manageAi(Summary|Draft|ContextConsent)28/.test(request.url())) requests.push(request.url());
  });
  try {
    await patient(page, app);
    await expect(button(page, "Agregar registro")).toBeEnabled();
    if (contextOn) {
      await grant(page);
      await button(page, "Crear borrador").click();
      await expect(button(page, "Enviar y guardar en borrador")).toBeVisible();
      expect(requests.some(url => url.includes("manageAiSummary28"))).toBe(false);
    } else {
      await expect(button(page, "Autorizar contexto IA")).toHaveCount(0);
      await expect(button(page, "Crear borrador")).toHaveCount(0);
      expect(requests).toEqual([]);
    }
    await expect(button(page, "Terminar y preparar ficha")).toHaveCount(0);
  } finally {
    await adminApps.deleteApp(app);
  }
});
