import { expect, test } from "@playwright/test";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "../helpers/privacy17-fixtures.mjs";
import { httpCall, seedSlots } from "../helpers/patient-http.mjs";
import { adminFirestore } from "../helpers/admin-sdk.mjs";

async function choose(page, name) {
  await page.getByRole("combobox", { name: "Diario de la terapia" }).locator("..").click();
  await page.getByRole("option", { name }).click();
}

test("the patient's diary isolates three balances, refreshes after a booking and stays usable without Lumis", async ({ page }) => {
  const db = adminFirestore.getFirestore(await seedPrivacy17({ currentShared: false }));
  await seedSlots(db);
  await db.doc("therapists/therapist-a").update({
    paymentRateId: "lumis-browser-rate", paymentRateSelectionVersion: 1,
  });
  await db.doc("payment_rates/lumis-browser-rate").set({
    name: "Tarifa sintética", amountMinor: 12000, currency: "PEN", version: 1,
    active: true, isTest: true, platformPercent: 30, psychologistPercent: 70,
    paymentUrl: "https://example.test/synthetic-payment",
  });
  await db.doc("survey_summaries/patient-b").set({
    uid: "patient-b", sessionId: "lumis-browser-survey", confirmed: true,
    summary: { motivoConsulta: "Motivo sintético" },
  });
  const activeRef = db.doc("terapias/b-active");
  const therapy = (await activeRef.get()).data();
  await activeRef.update({ terapeutaNombre: "QA Lumis Primera" });
  await db.doc("terapias/b-old").update({ terapeutaNombre: "QA Lumis Segunda" });
  await db.doc("terapias/lumis-third").set({ ...therapy, terapeutaNombre: "QA Lumis Tercera", citas: [] });

  await page.goto("/login");
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(`${accounts.B.uid}@example.test`);
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/registro-emocional");
  await expect(page.getByText("Selecciona una terapia para abrir su diario.")).toBeVisible();
  const panel = page.getByRole("region", { name: "Saldo de Lumis" });
  await expect(panel).toHaveCount(0);
  await choose(page, /QA Lumis Primera/);
  await expect(panel.getByText("Lumis · Sin recarga todavía")).toBeVisible();

  const add = page.getByRole("button", { name: "Agregar registro", exact: true });
  await add.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Triste", exact: true }).click();
  await dialog.getByRole("button", { name: "Guardar registro" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Triste · intensidad 5/10", { exact: true })).toBeVisible();

  await db.doc("reschedule_credit_demo_wallets/patient-b").set({
    currency: "PEN", availableMinor: 12000, heldMinor: 0, version: 1,
  });
  const slot = "review-ten";
  const call = (name, data) => httpCall("B", name, data);
  const quote = await call("getBookingQuote", { therapistId: "therapist-a", therapyId: "b-active", availabilitySlotId: slot });
  const booked = await call("reserveAppointment", {
    mode: "patient", terapeutaId: "therapist-a", terapiaId: "b-active",
    availabilitySlotId: slot, requestId: "lumis-browser-booking", shareSurveyHistoryConsent: true,
    quoteId: quote.quoteId, confirmCreditDemo: true,
  });
  const refresh = panel.getByRole("button", { name: "Actualizar saldo de Lumis" });
  await refresh.click();
  await expect(panel.getByText("100 Lumis", { exact: true })).toBeVisible();
  await expect(panel.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");

  for (const name of [/QA Lumis Segunda/, /QA Lumis Tercera/]) {
    await choose(page, name);
    await expect(panel.getByText("Lumis · Sin recarga todavía")).toBeVisible();
    await expect(panel.getByText("100 Lumis")).toHaveCount(0);
  }
  await choose(page, /QA Lumis Primera/);
  await expect(panel.getByText("100 Lumis", { exact: true })).toBeVisible();

  const endpoint = "**/getPatientLumisBalance";
  let release;
  const resolveRequest = new Promise((resolve) => { release = resolve; });
  await page.route(endpoint, async (route) => {
    await resolveRequest;
    await route.abort();
  }, { times: 1 });
  await refresh.click();
  await expect(panel.getByText("Consultando saldo de Lumis…")).toBeVisible();
  release();
  await expect(panel.getByText("No pudimos consultar tu saldo de Lumis")).toBeVisible();
  await expect(add).toBeEnabled();

  await call("changeAppointmentStatus", {
    mode: "patient", appointmentId: booked.appointmentId, status: "cancelada", requestId: "lumis-browser-cancel",
  });
  await refresh.click();
  await expect(panel.getByText("0 Lumis", { exact: true })).toBeVisible();
  await expect(panel.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");

  await activeRef.update({ estado: "finalizado" });
  await refresh.click();
  await expect(panel.getByText("Lumis · Saldo no disponible")).toBeVisible();
  await expect(panel.getByText("0 Lumis", { exact: true })).toHaveCount(0);
});
