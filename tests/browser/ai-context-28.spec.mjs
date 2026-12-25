import { expect, test } from "@playwright/test";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "../helpers/privacy17-fixtures.mjs";
import { adminApps, adminFirestore } from "../helpers/admin-sdk.mjs";

const enabled = process.env.VITE_ENABLE_AI_CONTEXT_28_QA === "true";

async function signIn(page, role, mode) {
  await page.goto("/login");
  await page.evaluate(value => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(`${accounts[role].uid}@example.test`);
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/registro-emocional");
}

async function chooseDiary(page, title) {
  await page.getByRole("combobox", { name: "Diario de la terapia" }).locator("..").click();
  await page.getByRole("option", { name: title }).click();
}

test("patient controls AI consent and psychologist saves only the separate orientation", async ({ page, browser }) => {
  test.setTimeout(105_000);
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  await db.doc("terapias/b-active").update({ fechaCreacion: "2026-08-14" });
  const context = await browser.newContext({ viewport: page.viewportSize(), baseURL: "http://127.0.0.1:5178" });
  const professional = await context.newPage();
  const calls = [];
  for (const surface of [page, professional]) {
    surface.on("request", request => {
      if (/manageAi(ContextConsent|Orientation)28/.test(request.url())) calls.push(request.url());
    });
  }
  try {
    await signIn(page, "B", "patient");
    await chooseDiary(page, /13\/8\/2026|14\/8\/2026/);
    await expect(page.getByText("QA-DIARIO-ACTUAL").first()).toBeVisible();
    await signIn(professional, "A", "psychologist");
    await expect(professional.getByText("Aún no hay registros emocionales")).toBeVisible();
    if (!enabled) {
      await expect(page.getByRole("heading", { name: "Permiso para usar contexto con IA" })).toHaveCount(0);
      await expect(professional.getByRole("heading", { name: "Orientación para IA" })).toHaveCount(0);
      expect(calls).toEqual([]);
      return;
    }

    await expect(page.getByText("Contexto IA desactivado", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Autorizar contexto IA", exact: true }).click();
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(page.getByText("Contexto IA desactivado", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Autorizar contexto IA", exact: true }).click();
    await page.getByRole("button", { name: "Confirmar permiso de contexto IA" }).click();
    await expect(page.getByText("Contexto IA autorizado", { exact: true })).toBeVisible();
    await expect(professional.getByRole("button", { name: "Autorizar contexto IA", exact: true })).toHaveCount(0);
    await expect(professional.getByText("QA-DIARIO-ACTUAL")).toHaveCount(0);

    const orientation = professional.getByRole("textbox", { name: "Orientación para esta terapia" });
    await orientation.fill("Orientación sintética independiente para IA");
    await professional.getByRole("button", { name: "Guardar orientación" }).click();
    await expect(professional.getByText("Orientación guardada.", { exact: true })).toBeVisible();
    await expect(professional.getByText(/Versión 1 ·/)).toBeVisible();
    await professional.reload();
    await expect(orientation).toHaveValue("Orientación sintética independiente para IA");
    await expect(professional.getByText("QA-DIARIO-ACTUAL")).toHaveCount(0);
    await expect(page.getByText("Orientación sintética independiente para IA")).toHaveCount(0);

    await chooseDiary(page, /31\/1\/2026|1\/2\/2026/);
    await expect(page.getByText("Contexto IA desactivado", { exact: true })).toBeVisible();
    await chooseDiary(page, /13\/8\/2026|14\/8\/2026/);
    await expect(page.getByText("Contexto IA autorizado", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Retirar permiso de contexto IA" }).click();
    await expect(page.getByText("Permiso de contexto IA retirado.", { exact: true })).toBeVisible();
    await page.reload();
    await chooseDiary(page, /13\/8\/2026|14\/8\/2026/);
    await expect(page.getByText("Contexto IA desactivado", { exact: true })).toBeVisible();
    await chooseDiary(page, /finalizado/);
    await expect(page.getByText("Historial de esta terapia · solo lectura")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Permiso para usar contexto con IA" })).toHaveCount(0);
  } finally {
    await context.close();
    await adminApps.deleteApp(app);
  }
});
