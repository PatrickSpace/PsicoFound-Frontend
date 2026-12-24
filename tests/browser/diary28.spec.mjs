import { expect, test } from "@playwright/test";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "../helpers/privacy17-fixtures.mjs";
import { adminFirestore } from "../helpers/admin-sdk.mjs";

async function signIn(page, role, mode) {
  await page.goto("/login");
  await page.evaluate((value) => localStorage.setItem("psicofound-active-mode", value), mode);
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

test("manual diary saves separate emotions and shares only the selected therapy when authorized", async ({ page, browser }, testInfo) => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  await db.doc("terapias/b-active").update({ fechaCreacion: "2026-08-14" });
  await db.doc("emotional_checkins/closed-proof").set({
    terapiaId: "b-other", pacienteUid: accounts.B.uid, terapeutaId: "therapist-d",
    mood: "QA-DIARIO-CERRADO", intensity: 7,
  });
  await signIn(page, "B", "patient");
  await expect(page.getByText("Selecciona una terapia para abrir su diario.")).toBeVisible();
  const add = page.getByRole("button", { name: "Agregar registro", exact: true });
  await expect(add).toBeDisabled();
  await chooseDiary(page, /13\/8\/2026|14\/8\/2026/);
  await expect(page.getByText("QA-DIARIO-ACTUAL").first()).toBeVisible();
  await add.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/solo puede leerlo si tú autorizas/)).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Energía" })).toBeHidden();
  await dialog.getByRole("button", { name: "Triste", exact: true }).click();
  await dialog.getByRole("button", { name: "Esperanzado/a", exact: true }).click();
  await dialog.getByRole("slider").nth(1).press("End");
  await dialog.getByRole("textbox", { name: "¿Qué pasó? (opcional)" }).fill("Contexto sintético de la terapia actual");
  await dialog.getByRole("button", { name: "Guardar registro" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Esperanzado/a · intensidad 10/10", { exact: true })).toBeVisible();

  await chooseDiary(page, /31\/1\/2026|1\/2\/2026/);
  await expect(page.getByText("QA-DIARIO-OTRA").first()).toBeVisible();
  await expect(page.getByText("Contexto sintético de la terapia actual")).toHaveCount(0);
  await chooseDiary(page, /finalizado/);
  await expect(page.getByText("Historial de esta terapia · solo lectura")).toBeVisible();
  await expect(page.getByText("QA-DIARIO-CERRADO").first()).toBeVisible();
  await expect(add).toBeDisabled();

  const professional = await browser.newPage({ viewport: page.viewportSize() });
  try {
    await signIn(professional, "A", "psychologist");
    await expect(professional.getByText("Aún no hay registros emocionales")).toBeVisible();
    await expect(professional.getByText("Contexto sintético de la terapia actual")).toHaveCount(0);
    await chooseDiary(page, /13\/8\/2026|14\/8\/2026/);
    await page.getByRole("link", { name: "Revisar permiso para compartir" }).click();
    await page.getByRole("button", { name: "Compartir el diario" }).click();
    await page.getByRole("button", { name: "Autorizar acceso al diario" }).click();
    await expect(page.getByRole("button", { name: "Dejar de compartir el diario" })).toBeVisible();
    await professional.reload();
    await expect(professional.getByText("Contexto sintético de la terapia actual")).toBeVisible();
    await page.getByRole("button", { name: "Dejar de compartir el diario" }).click();
    await page.getByRole("button", { name: "Confirmar retiro de acceso" }).click();
    await expect(page.getByRole("button", { name: "Compartir el diario" })).toBeVisible();
    await professional.reload();
    await expect(professional.getByText("Aún no hay registros emocionales")).toBeVisible();
    await expect(professional.getByText("Contexto sintético de la terapia actual")).toHaveCount(0);
    await page.goto("/registro-emocional");
    await chooseDiary(page, /13\/8\/2026|14\/8\/2026/);
    await page.getByRole("button", { name: "Editar registro" }).click();
    await page.getByRole("textbox", { name: "¿Qué pasó? (opcional)" }).fill("Nota editada QA");
    await page.getByRole("button", { name: "Guardar registro" }).click();
    await expect(page.getByText("Nota editada QA", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Archivar registro" }).click();
    await page.getByRole("button", { name: "Confirmar archivo" }).click();
    await expect(page.getByText("Nota editada QA", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Ver archivados" }).click();
    await expect(page.getByText("Nota editada QA", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Editar registro" })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("privacy-diary.png"), animations: "disabled" });
  } finally {
    await professional.close();
  }
});
