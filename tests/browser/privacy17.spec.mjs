import { test, expect } from "@playwright/test";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "../helpers/privacy17-fixtures.mjs";

async function login(page, who, mode) {
  await page.goto("/login");
  await page.evaluate((value) => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(`${accounts[who].uid}@example.test`);
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

test("privacy settings withdraw and restore the diary from the latest active therapy", async ({page, browser}, testInfo) => {
  await seedPrivacy17();
  await login(page, "B", "patient");
  await page.goto("/configuracion");
  await page.getByRole("button", { name: "Privacidad de mi última terapia activa" }).click();
  await expect(page).toHaveURL(/id=b-active/);
  const panel = page.getByRole("region", { name: "Privacidad de esta terapia" });
  const professional = await browser.newPage();
  try {
    await login(professional, "A", "psychologist");
    await professional.goto("/registro-emocional");
    await expect(professional.getByText("QA-DIARIO-ACTUAL").first()).toBeVisible();
    await panel.getByRole("button", { name: "Dejar de compartir el diario" }).click();
    await page.getByRole("button", { name: "Volver", exact: true }).click();
    await expect(panel.getByText("Tu psicólogo puede consultar", { exact: false })).toBeVisible();
    await panel.getByRole("button", { name: "Dejar de compartir el diario" }).click();
    await page.getByRole("button", { name: "Confirmar retiro de acceso" }).click();
    await expect(panel.getByText("entradas anteriores", { exact: false })).toBeVisible();
    await page.reload();
    await expect(panel.getByRole("button", { name: "Compartir el diario" })).toBeVisible();
    await professional.reload();
    await expect(professional.getByText("Aún no hay registros emocionales")).toBeVisible();
    await expect(professional.getByText("QA-DIARIO-ACTUAL")).toHaveCount(0);
    await professional.getByRole("combobox", { name: "Diario de la terapia" }).locator("..").click();
    await professional.getByRole("option", { name: /31\/1\/2026|1\/2\/2026/ }).click();
    await expect(professional.getByText("QA-DIARIO-OTRA").first()).toBeVisible();
    await expect(professional.getByText("QA-DIARIO-ACTUAL")).toHaveCount(0);
    await panel.getByRole("button", { name: "Compartir el diario" }).click();
    await page.getByRole("button", { name: "Autorizar acceso al diario" }).click();
    await expect(panel.getByText("Tu psicólogo puede consultar", { exact: false })).toBeVisible();
    await professional.reload();
    await expect(professional.getByText("QA-DIARIO-ACTUAL").first()).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("privacy-therapy.png"), animations: "disabled" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  } finally {
    await professional.close();
  }
});
