import { expect, test } from "@playwright/test";
import { accounts, password, projectId, seedFollowup } from "../helpers/followup-fixtures.mjs";
import { adminApps, adminFirestore } from "../helpers/admin-sdk.mjs";

async function logIn(page, role, mode) {
  await page.goto("/login");
  await page.evaluate((value) => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(`${accounts[role].uid}@example.test`);
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

test("the built client writes and reads the legacy diary against main with #28 disabled", async ({ page, browser }, testInfo) => {
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const path = "therapy_diary_entries/qa-private-probe";
  await db.doc(path).set({ pacienteUid: accounts.B.uid, terapiaId: "b-active", terapeutaId: "therapist-a", note: "QA-PRIVADO-28" });
  const calls = [];
  page.on("request", (request) => calls.push(request.url()));
  const clinician = await browser.newPage({ viewport: page.viewportSize() });
  clinician.on("request", (request) => calls.push(request.url()));
  try {
    await logIn(page, "B", "patient");
    await page.evaluate(() => localStorage.setItem("VITE_ENABLE_DIARY_28_QA", "true"));
    await page.goto("/registro-emocional?diary28=true&VITE_ENABLE_DIARY_28_QA=true");
    await expect(page.getByRole("heading", { name: "Registro emocional" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Diario de la terapia" })).toHaveCount(0);
    const open = page.getByRole("button", { name: "Agregar registro", exact: true });
    await expect(open).toBeEnabled();
    if (testInfo.project.use.hasTouch) await open.tap();
    else await open.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "¿Qué sentiste?" })).toHaveCount(0);
    await dialog.getByRole("combobox", { name: "Estado principal" }).locator("..").click();
    await page.getByRole("option", { name: "Triste", exact: true }).click();
    await dialog.getByRole("textbox", { name: "Nota compartida con tu profesional" })
      .fill("QA-MAIN-COMPATIBILIDAD");
    await dialog.getByRole("button", { name: "Guardar registro" }).click();
    await expect(page.getByText("QA-MAIN-COMPATIBILIDAD", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Editar registro" })).toHaveCount(0);

    await logIn(clinician, "A", "psychologist");
    await clinician.goto("/registro-emocional");
    await expect(clinician.getByText("QA-MAIN-COMPATIBILIDAD", { exact: true })).toBeVisible();
    await expect(clinician.getByText("QA-PRIVADO-28")).toHaveCount(0);
    const saved = await db.collection("emotional_checkins").where("pacienteUid", "==", accounts.B.uid).get();
    expect(saved.docs.some((doc) => doc.data().note === "QA-MAIN-COMPATIBILIDAD")).toBe(true);
    expect(calls.some((url) => /amendManualDiaryEntry|readPrivacyProtectedTherapyPage|therapy_diary_entries/.test(url))).toBe(false);
  } finally {
    await clinician.close();
    await adminApps.deleteApp(app);
  }
});

test("baseline rules deny #28 directly even to a signed-in patient and professional", async () => {
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const path = "therapy_diary_entries/qa-private-probe";
  await db.doc(path).set({ pacienteUid: accounts.B.uid, terapiaId: "b-active", terapeutaId: "therapist-a" });
  try {
    for (const role of ["B", "A"]) {
      const auth = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: `${accounts[role].uid}@example.test`, password, returnSecureToken: true }),
      });
      expect(auth.status).toBe(200);
      const headers = { authorization: `Bearer ${(await auth.json()).idToken}`, "content-type": "application/json" };
      const direct = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/${path}`;
      expect((await fetch(direct, { headers })).status).toBe(403);
      expect((await fetch(direct, { method: "PATCH", headers, body: JSON.stringify({ fields: {} }) })).status).toBe(403);
      const functions = `http://127.0.0.1:5001/${projectId}/southamerica-east1`;
      expect((await fetch(`${functions}/amendManualDiaryEntry`, {
        method: "POST", headers, body: JSON.stringify({ data: {} }),
      })).status).toBe(404);
      expect((await fetch(`${functions}/createEmotionalCheckin`, {
        method: "POST", headers, body: JSON.stringify({ data: {
          mode: "patient", terapiaId: "b-active", requestId: "qa-manual",
          emotions: [{ mood: "Triste", intensity: 4 }],
        } }),
      })).status).toBe(403);
    }
  } finally {
    await adminApps.deleteApp(app);
  }
});
