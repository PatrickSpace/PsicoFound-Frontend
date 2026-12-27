import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { httpCall, seedPatient } from "../helpers/patient-http.mjs";
import { syntheticCommercial } from "../helpers/pilot-policy.mjs";

const require = createRequire(import.meta.url);
const { validateCommercialPolicy } = require("../../functions/src/payments/commercialPolicy");
const { receiptRef } = require("../../functions/src/payments/paymentOperationHandlers");
const endpoint = "manageAppointmentAbsence23Qa";
const enabled = process.env.VITE_ENABLE_APPOINTMENT_ABSENCE_23_QA === "true";
const id = "browser-absence-choice";
const dialog = page => page.getByRole("dialog", { name: "Resolución de la cita (QA)" });
const trigger = page => page.getByRole("button", { name: "Consultar resolución de la cita (QA)" });
let db;

test.beforeEach(async ({ context }) => {
  assert.equal(process.env.GCLOUD_PROJECT, "demo-lurems-followup");
  assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^127\.0\.0\.1:(8080|8189)$/);
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  await context.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
  db = adminFirestore.getFirestore(await seedPatient());
});

async function seedCase({ confirmedByAdmin = true, modality = "remoto" } = {}) {
  const startAtMs = Date.now() - 2 * 60 * 60_000;
  const scope = { appointmentId: id, therapyId: "b-active", patientUid: accounts.B.uid,
    therapistId: "therapist-a", professionalUid: accounts.A.uid, modality,
    startAtMs, appointmentVersion: 1 };
  const commercialPolicy = validateCommercialPolicy(syntheticCommercial, {
    FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT: process.env.GCLOUD_PROJECT,
  });
  const paymentReference = "qa-receipt-" + id;
  const batch = db.batch();
  batch.set(db.doc(`citas/${id}`), { citaId: id, estado: "confirmada", paymentOperationId: id,
    version: 1, startAtIso: new Date(startAtMs).toISOString(), modalidad: modality,
    terapiaId: scope.therapyId, pacienteUid: scope.patientUid, terapeutaId: scope.therapistId });
  batch.set(db.doc(`payment_operations/${id}`), { appointmentId: id, therapyId: scope.therapyId,
    patientUid: scope.patientUid, therapistId: scope.therapistId, status: "confirmed",
    reference: id, paymentReference, amountMinor: 12345, currency: "PEN",
    createdAt: adminFirestore.Timestamp.now(), rateSnapshot: { commercialPolicy } });
  batch.set(receiptRef(db, commercialPolicy, "payment", paymentReference), {
    operationId: id, kind: "payment",
  });
  batch.set(db.doc(`appointment_absence_23_payment_proofs_qa/${id}`), {
    synthetic: true, verified: true, operationId: id, paymentReference, source: "qa_verified_gateway_receipt",
    currency: "PEN", grossMinor: 12345, gatewayFeeMinor: null,
  });
  batch.set(db.doc("appointment_absence_23_reviewers_qa/review-admin"), { enabled: true });
  if (confirmedByAdmin) {
    batch.set(db.doc(`appointment_absence_23_evidence_qa/${id}`), {
      ...scope, synthetic: true, verified: true, reference: "qa-choice-evidence",
      source: modality === "remoto" ? "qa_online_session_record" : "qa_onsite_attendance_record",
      observedThroughMs: startAtMs + 60 * 60_000, patient: "attended_confirmed", psychologist: "absent_confirmed",
    });
  }
  await batch.commit();
  if (confirmedByAdmin) {
    const { version, proposal } = await httpCall("review-admin", endpoint, { action: "status", operationId: id });
    const reviewed = await httpCall("review-admin", endpoint, {
      action: "review", operationId: id, version, expectedDigest: proposal.digest,
    });
    expect(reviewed.eligibility).toBe("patient_choice_required");
  }
}

async function login(page, account = "B") {
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("psicofound-active-mode", "patient"));
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(`${accounts[account].uid}@example.test`);
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/sesiones?therapyId=b-active");
}

test("patient chooses an audited pending outcome once and sees it after reload", async ({ page }, info) => {
  test.skip(!enabled);
  const mobile = info.project.name === "mobile";
  const label = mobile ? "Devolución al medio de pago original" : "Saldo reutilizable";
  const value = mobile ? "refund" : "credit";
  await seedCase({ modality: mobile ? "presencial" : "remoto" });
  for (const who of ["A", "C", "review-admin"]) {
    await assert.rejects(httpCall(who, endpoint, { action: "patient_status", operationId: id }),
      { code: "permission-denied" });
    await assert.rejects(httpCall(who, endpoint, { action: "choose", operationId: id, choice: value, version: 1 }),
      { code: "permission-denied" });
  }
  await login(page);
  let submissions = 0;
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith(endpoint) &&
        request.postDataJSON().data.action === "choose") submissions++;
  });
  await trigger(page).click();
  await expect(dialog(page)).toContainText(/S\/\s*123\.45/);
  const confirm = dialog(page).getByRole("button", { name: "Confirmar elección" });
  await expect(confirm).toBeDisabled();
  await dialog(page).getByRole("radio", { name: label }).check();
  await confirm.evaluate(button => { button.click(); button.click(); });
  await expect(dialog(page)).toContainText(label + " · Pendiente de procesamiento.");
  expect(submissions).toBe(1);
  const retry = await httpCall("B", endpoint, { action: "choose", operationId: id, choice: value, version: 1 });
  expect(retry.choice).toBe(value);
  await page.reload();
  await trigger(page).click();
  await expect(dialog(page)).toContainText(label + " · Pendiente de procesamiento.");
  await expect(confirm).toHaveCount(0);
  const decision = db.doc(`appointment_absence_23_decisions_qa/${id}`);
  const audit = await decision.collection("audit").get();
  expect(audit.size).toBe(2);
  expect(audit.docs.find(doc => doc.get("action") === "choose")?.get("actorUid")).toBe(accounts.B.uid);
  expect((await db.doc(`payment_operations/${id}`).get()).get("status")).toBe("confirmed");
  for (const name of ["professional_transfers", "reschedule_credit_demo_wallets", "payment_audit"]) {
    expect((await db.collection(name).get()).empty).toBe(true);
  }
});

test("unverified case shows no choice; a newly disputed decision is rejected on submission", async ({ page }, info) => {
  test.skip(!enabled);
  const dispute = info.project.name === "mobile";
  await seedCase({ confirmedByAdmin: dispute });
  await login(page);
  await trigger(page).click();
  const confirm = dialog(page).getByRole("button", { name: "Confirmar elección" });
  if (dispute) {
    await dialog(page).getByRole("radio", { name: "Saldo reutilizable" }).check();
    await db.doc(`appointment_closure_23_qa/${id}`).set({ state: "review_required", reason: "patient_dispute" });
    await confirm.click();
  }
  await expect(dialog(page)).toContainText("Por ahora no hay una elección disponible");
  await expect(confirm).toHaveCount(0);
  await expect(dialog(page)).not.toContainText(/123\.45/);
  expect((await db.doc(`appointment_absence_23_decisions_qa/${id}`).get()).get("choice") ?? null).toBeNull();
});

test("flag off keeps the payment visible and no absence request leaves Web", async ({ page }) => {
  test.skip(enabled);
  await seedCase({ confirmedByAdmin: false });
  const calls = [];
  page.on("request", request => { if (request.url().endsWith(endpoint)) calls.push(request.url()); });
  await login(page);
  await expect(page.getByText("Referencia Lurems: " + id)).toBeVisible();
  await expect(trigger(page)).toHaveCount(0);
  expect(calls).toEqual([]);
  await assert.rejects(httpCall("B", endpoint, { action: "patient_status", operationId: id }),
    { code: "failed-precondition" });
});
