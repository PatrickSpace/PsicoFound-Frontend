import { test, expect } from "@playwright/test";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "../helpers/privacy17-fixtures.mjs";
import { adminFirestore } from "../helpers/admin-sdk.mjs";

async function signIn(page, who, mode) {
  await page.goto("/login");
  await page.evaluate((value) => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(`${accounts[who].uid}@example.test`);
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/registro-emocional");
}

test("patient and clinician see different diary projections and notes remain private", async ({ page, browser }) => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const common = { pacienteUid: accounts.B.uid, terapeutaId: "therapist-a", terapiaId: "b-active", version: 1 };
  await db.doc("terapias/b-active").update({ fechaCreacion: "2026-08-14" });
  await db.doc("therapy_diary_entries/compartido").set({
    ...common, emotions: [{ mood: "Tranquilo/a", intensity: 4 }],
    note: "CONTEXTO-PRIVADO-QA", sharedDiaryFields: ["emotions"], createdAt: new Date().toISOString(),
  });
  await db.doc("therapy_diary_entries/privado").set({
    ...common, emotions: [{ mood: "Triste", intensity: 9 }],
    note: "ENTRADA-PRIVADA-QA", createdAt: new Date().toISOString(),
  });
  const clinician = await browser.newPage({ viewport: page.viewportSize() });
  try {
    await signIn(page, "B", "patient");
    await page.getByRole("combobox", { name: "Diario de la terapia" }).locator("..").click();
    await page.getByRole("option", { name: /13\/8\/2026|14\/8\/2026/ }).click();
    await expect(page.getByText("ENTRADA-PRIVADA-QA")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Triste", exact: true })).toBeVisible();
    await signIn(clinician, "A", "psychologist");
    await expect(clinician.getByRole("heading", { name: "Tranquilo/a", exact: true })).toBeVisible();
    await expect(clinician.getByRole("heading", { name: "Triste", exact: true })).toHaveCount(0);
    await expect(clinician.getByText("CONTEXTO-PRIVADO-QA")).toHaveCount(0);
    await expect(clinician.getByText("ENTRADA-PRIVADA-QA")).toHaveCount(0);
    await clinician.getByRole("combobox", { name: "Periodo" }).locator("..").click();
    await clinician.getByRole("option", { name: "Últimos 7 días" }).click();
    await expect(clinician.getByRole("heading", { name: "Tranquilo/a", exact: true })).toBeVisible();

    const sharedEntry = clinician.locator(".checkin-item").filter({ hasText: "Tranquilo/a · intensidad 4/10" });
    await sharedEntry.getByRole("button", { name: "Nota privada" }).click();
    const dialog = clinician.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Nota para preparar la sesión" }).fill("OBSERVACIÓN-CLÍNICA-QA");
    await dialog.getByRole("button", { name: "Guardar nota" }).click();
    await expect(clinician.getByText("Nota guardada.")).toBeVisible();
    await expect(page.getByText("OBSERVACIÓN-CLÍNICA-QA")).toHaveCount(0);

    const ownEntry = page.locator(".checkin-item").filter({ hasText: "CONTEXTO-PRIVADO-QA" });
    await ownEntry.getByRole("button", { name: "Elegir qué compartir" }).click();
    await page.getByRole("checkbox", { name: "Emociones e intensidades" }).uncheck();
    await page.getByRole("button", { name: "Guardar permiso" }).click();
    await expect(page.getByRole("dialog")).toBeHidden();
    await clinician.reload();
    await expect(clinician.getByText("Tranquilo/a · intensidad 4/10", { exact: true })).toHaveCount(0);
    await expect(clinician.getByText("OBSERVACIÓN-CLÍNICA-QA")).toHaveCount(0);
    await expect(page.getByText("CONTEXTO-PRIVADO-QA")).toBeVisible();
  } finally {
    await clinician.close();
  }
});
