import { expect, test } from "@playwright/test";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "../helpers/privacy17-fixtures.mjs";
import { adminApps, adminFirestore } from "../helpers/admin-sdk.mjs";
import { confirmed, diary, secretSummary, secretTurn } from "../helpers/ai-share-28-fixtures.mjs";

const enabled = process.env.VITE_ENABLE_AI_SHARE_28_QA === "true";
const featured = /13\/8\/2026|14\/8\/2026/;
const previous = /31\/1\/2026|1\/2\/2026/;
const button = (page, name) => page.getByRole("button", { name, exact: true });
const summaryButton = page => button(page, "Ver ficha compartida");
const chatButton = page => button(page, "Ver conversación compartida");

async function select(page, title = featured) {
  await page.getByRole("combobox", { name: "Diario de la terapia" }).locator("..").click();
  await page.getByRole("option", { name: title }).click();
}

async function enter(page, who, mode, choose = true) {
  await page.goto("/login");
  await page.evaluate(value => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(accounts[who].uid + "@example.test");
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await button(page, "Iniciar Sesión").click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/registro-emocional");
  if (choose) await select(page);
}

async function edit(page, summary, conversation) {
  await button(page, "Editar permisos").click();
  await page.getByRole("checkbox", { name: "Compartir ficha emocional" }).setChecked(summary);
  await page.getByRole("checkbox", { name: "Compartir conversación completa" }).setChecked(conversation);
}

async function save(page) {
  await button(page, "Confirmar cambios de privacidad").click();
  await expect(page.getByText("Permisos actualizados.")).toBeVisible();
}

function latch() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test("patient selects independent permissions and professional sees only the authorized resource", async ({ page, browser }) => {
  test.skip(!enabled);
  test.setTimeout(165_000);
  const app = await seedPrivacy17();
  const psychologist = await browser.newPage({ viewport: page.viewportSize() });
  const outsider = await browser.newPage({ viewport: page.viewportSize() });
  const requests = [];
  const release = latch();
  try {
    await adminFirestore.getFirestore(app).doc("terapias/b-active").update({ fechaCreacion: "2026-08-14" });
    await confirmed();
    await enter(page, "B", "patient");
    await enter(psychologist, "A", "psychologist");
    await expect(page.getByText("Ficha privada · Conversación privada")).toBeVisible();
    await expect(psychologist.getByText("No hay registros asistidos compartidos.")).toBeVisible();

    await edit(page, true, false);
    await button(page, "Cancelar").click();
    await expect(page.getByText("Ficha privada · Conversación privada")).toBeVisible();
    await page.route("**/manageAiShare28", async route => {
      const data = route.request().method() === "POST" && route.request().postDataJSON()?.data;
      if (data?.action !== "set") return route.continue();
      requests.push(data);
      if (requests.length !== 1) return route.continue();
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort();
    });
    await edit(page, true, false);
    await button(page, "Confirmar cambios de privacidad").click();
    await expect(page.getByText(/No pudimos confirmar el cambio/)).toBeVisible();
    await button(page, "Reintentar cambios de privacidad").click();
    await expect(page.getByText("Ficha compartida · Conversación privada")).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    await button(psychologist, "Actualizar registros").click();
    await expect(chatButton(psychologist)).toHaveCount(0);
    await summaryButton(psychologist).click();
    await expect(psychologist.getByText(secretSummary, { exact: true })).toBeVisible();
    await expect(psychologist.getByText(secretTurn, { exact: true })).toHaveCount(0);

    await enter(outsider, "D", "psychologist", false);
    await expect(outsider.getByText(secretSummary, { exact: true })).toHaveCount(0);
    await expect(summaryButton(outsider)).toHaveCount(0);

    await edit(page, false, true);
    await save(page);
    await expect(psychologist.getByText(secretSummary, { exact: true })).toHaveCount(0);
    await expect(summaryButton(psychologist)).toHaveCount(0);
    await chatButton(psychologist).click();
    await expect(psychologist.getByText(secretTurn, { exact: false })).toBeVisible();
    await select(psychologist, previous);
    await expect(psychologist.getByText(secretTurn, { exact: false })).toHaveCount(0);
    await expect(chatButton(psychologist)).toHaveCount(0);

    await edit(page, true, true);
    await save(page);
    await select(psychologist);
    await expect(summaryButton(psychologist)).toBeVisible();
    await expect(chatButton(psychologist)).toBeVisible();

    const held = latch();
    await psychologist.route("**/manageAiShare28", async route => {
      const data = route.request().method() === "POST" && route.request().postDataJSON()?.data;
      if (data?.action !== "read") return route.continue();
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      held.resolve();
      await release.promise;
      await route.fulfill({ response });
    });
    await psychologist.evaluate(marker => {
      window.qaLateTextWasVisible = false;
      new MutationObserver(() => {
        if (document.body.textContent.includes(marker)) window.qaLateTextWasVisible = true;
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    }, secretTurn);
    await chatButton(psychologist).click();
    await held.promise;
    await diary("withdraw", 1);
    await diary("share", 2);
    release.resolve();
    await expect(psychologist.getByText("No hay registros asistidos compartidos.")).toBeVisible();
    await expect(psychologist.getByText(secretTurn, { exact: false })).toHaveCount(0);
    await expect(summaryButton(psychologist)).toHaveCount(0);
    expect(await psychologist.evaluate(() => window.qaLateTextWasVisible)).toBe(false);

    await page.reload();
    await select(page);
    await expect(page.getByText("Ficha privada · Conversación privada")).toBeVisible();
    await edit(page, true, false);
    await save(page);
    await button(psychologist, "Actualizar registros").click();
    await expect(summaryButton(psychologist)).toBeVisible();
    await expect(chatButton(psychologist)).toHaveCount(0);
    await summaryButton(psychologist).click();
    await expect(psychologist.getByText(secretSummary, { exact: true })).toBeVisible();
    await edit(page, false, false);
    await save(page);
    await expect(psychologist.getByText(secretSummary, { exact: true })).toHaveCount(0);
    await expect(psychologist.getByText("No hay registros asistidos compartidos.")).toBeVisible();
    for (const view of [page, psychologist]) {
      expect(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  } finally {
    release.resolve();
    await psychologist.context().close();
    await outsider.context().close();
    await adminApps.deleteApp(app);
  }
});

test("flag off hides sharing and makes no sharing requests while manual diary works", async ({ page }) => {
  test.skip(enabled);
  const app = await seedPrivacy17();
  const called = [];
  page.on("request", req => { if (req.url().endsWith("/manageAiShare28")) called.push(req.url()); });
  try {
    await adminFirestore.getFirestore(app).doc("terapias/b-active").update({ fechaCreacion: "2026-08-14" });
    await enter(page, "B", "patient");
    await expect(page.getByText("QA-DIARIO-ACTUAL").first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Privacidad de registros asistidos" })).toHaveCount(0);
    expect(called).toHaveLength(0);
  } finally {
    await adminApps.deleteApp(app);
  }
});
