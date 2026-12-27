import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test, expect } from "@playwright/test";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { httpCall, seedPatient } from "../helpers/patient-http.mjs";
import { syntheticCommercial } from "../helpers/pilot-policy.mjs";

const require = createRequire(import.meta.url);
const { validateCommercialPolicy } = require("../../functions/src/payments/commercialPolicy");
const { receiptRef } = require("../../functions/src/payments/paymentOperationHandlers");
const { wallParts } = require("../../functions/src/appointments/schedulePolicy.mjs");
const endpoint = "getProfessionalSettlement33Qa";
const enabled = process.env.VITE_ENABLE_PROFESSIONAL_SETTLEMENT_33_QA === "true";
const adminOrigin = process.env.LUREMS_ADMIN_QA_ORIGIN;
let db;

test.beforeEach(async ({ context }) => {
  assert.equal(process.env.GCLOUD_PROJECT, "demo-lurems-followup");
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8189");
  await context.route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
  db = adminFirestore.getFirestore(await seedPatient());
});

async function seed({ id, therapist = "a", status = "completed", now }) {
  const start = status === "upcoming" ? now + 60 * 60_000 : Date.now() - 2 * 60 * 60_000;
  const professional = therapist === "a" ? accounts.A : accounts.D;
  const therapyId = therapist === "a" ? "b-active" : "b-other";
  const therapistId = "therapist-" + therapist;
  const scope = { startAtMs: start, patientUid: accounts.B.uid, therapistId,
    professionalUid: professional.uid, modality: "remoto", therapyId };
  const closed = start + 60 * 60_000;
  const commercialPolicy = validateCommercialPolicy(syntheticCommercial, {
    FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT: process.env.GCLOUD_PROJECT,
  });
  const paymentReference = "qa-gateway-" + id;
  const batch = db.batch();
  batch.set(db.doc(`citas/${id}`), { citaId: id, estado: status === "completed" ? "realizada" : "confirmada",
    paymentOperationId: id, version: status === "completed" ? 2 : 1,
    startAtIso: new Date(start).toISOString(), modalidad: "remoto",
    terapiaId: therapyId, pacienteUid: accounts.B.uid, terapeutaId: therapistId,
    ...(status === "completed" ? { completedBy: professional.uid, completedAt: adminFirestore.Timestamp.fromMillis(closed) } : {}),
    notas: "CLINICO-NO-MOSTRAR",
  });
  batch.set(db.doc(`payment_operations/${id}`), { appointmentId: id, therapyId,
    patientUid: accounts.B.uid, therapistId, status: "confirmed", amountMinor: 12345, currency: "PEN",
    paymentReference, rateSnapshot: { commercialPolicy, psychologistPercent: 70, platformPercent: 30 } });
  batch.set(receiptRef(db, commercialPolicy, "payment", paymentReference), { operationId: id, kind: "payment" });
  batch.set(db.doc(`appointment_absence_23_payment_proofs_qa/${id}`), {
    synthetic: true, verified: true, operationId: id, paymentReference, source: "qa_verified_gateway_receipt",
    grossMinor: 12345, gatewayFeeMinor: 367, currency: "PEN",
    fundsAvailable: true, fundsAvailableMinor: 11978,
    fundsAvailableAtMs: closed, fundsVerifiedAtMs: closed + 1,
  });
  if (status === "completed") {
    batch.set(db.doc(`appointment_closure_23_qa/${id}`), {
      ...scope, appointmentVersion: 1, state: "eligible", reason: "patient_confirmed", closedAtMs: closed,
      deadlineAtMs: closed + 48 * 60 * 60_000, patientDecision: { action: "confirm", atMs: closed + 100 },
    });
    batch.set(db.doc(`appointment_presence_23_qa/${id}/windows/${start}`), { ...scope,
      patient: { recordedAt: adminFirestore.Timestamp.fromMillis(start) },
      psychologist: { recordedAt: adminFirestore.Timestamp.fromMillis(start + 100) },
    });
  }
  if (status === "penalty") {
    batch.set(db.doc(`appointment_absence_23_evidence_qa/${id}`), {
      ...scope, appointmentId: id, appointmentVersion: 1, synthetic: true, verified: true,
      reference: "qa-absence-" + id, source: "qa_online_session_record",
      observedThroughMs: closed, patient: "absent_confirmed", psychologist: "attended_confirmed",
    });
  }
  await batch.commit();
}

async function login(page, who = "A") {
  await page.goto("/login");
  await page.evaluate(() => localStorage.setItem("psicofound-active-mode", "psychologist"));
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(`${accounts[who].uid}@example.test`);
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/psicologo/sesiones");
}

async function adminPayment(context, now, ownDraft) {
  const admin = await context.newPage();
  await admin.goto(adminOrigin + "/admin/liquidaciones");
  await admin.getByLabel("Correo electrónico").fill("review-admin@example.test");
  await admin.getByLabel("Contraseña").fill(password);
  await admin.getByRole("button", { name: "Iniciar sesión" }).click();
  const card = admin.getByText("Profesional A", { exact: true }).locator("../..");
  await card.getByRole("button", { name: "Ver liquidación" }).click();
  const dialog = admin.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: "Confirmo la revisión de las partidas y el importe" }).check();
  await dialog.getByRole("button", { name: "Aprobar borrador" }).click();
  await expect(dialog.getByText("Aprobada · pendiente de pago")).toBeVisible();
  const transfer = { reference: "qa-banco-privado-33", amountMinor: 20619, transferredAtMs: now,
    evidence: "qa-constancia-privada-33", synthetic: true, verified: true, draftId: ownDraft, currency: "PEN" };
  await db.doc(`settlement_33_external_test_receipts_qa/${transfer.reference}`).set(transfer);
  const { date, time } = wallParts(new Date(now), "America/Lima");
  await dialog.getByLabel("Referencia simulada").fill(transfer.reference);
  await dialog.getByLabel("Constancia QA").fill(transfer.evidence);
  await dialog.getByLabel("Importe transferido (PEN)").fill("206.19");
  await dialog.getByLabel("Fecha y hora de la constancia · Lima").fill(`${date}T${time}`);
  await dialog.getByRole("button", { name: "Registrar pago simulado" }).click();
  await expect(dialog.getByText("Pagada en simulación")).toBeVisible({ timeout: 15000 });
  await admin.close();
}

test("Admin settlement appears exclusively in the linked professional panel, including late adjustment", async ({ page, context }) => {
  test.skip(!enabled || !adminOrigin);
  const now = Number(process.env.SETTLEMENT_DRAFT_33_QA_CLOCK_MS);
  await db.doc("appointment_absence_23_reviewers_qa/review-admin").set({ enabled: true,
    canGenerateSettlementDraft: true, canReviewSettlementDraft: true, canRecordSettlementTestTransfer: true });
  for (const [id, status, therapist] of [["income-normal", "completed", "a"],
    ["income-penalty", "penalty", "a"], ["income-upcoming", "upcoming", "a"],
    ["income-retained", "unclear", "a"], ["foreign-private-33", "completed", "d"]]) {
    await seed({ id, status, therapist, now });
  }
  const preview = await httpCall("review-admin", "manageAppointmentAbsence23Qa", { action: "status", operationId: "income-penalty" });
  await httpCall("review-admin", "manageAppointmentAbsence23Qa", {
    action: "review", operationId: "income-penalty", version: preview.version, expectedDigest: preview.proposal.digest,
  });
  await db.doc("settlement_33_calendar_qa/peru").set({
    synthetic: true, verified: true, country: "PE", timeZone: "America/Lima",
    version: "qa-calendar-web", reference: "qa-calendar-proof",
    validFrom: "2020-01-01", validThrough: "2099-12-31",
    verifiedAtMs: Date.now(), holidays: [],
  });
  const cut = await httpCall("review-admin", "runSettlementDraft33Qa", {});
  expect(cut.included).toBe(3);
  const ownDraft = cut.cutoffDate + "_therapist-a";
  const otherDraft = cut.cutoffDate + "_therapist-d";
  for (const who of ["B", "review-admin", "X"]) {
    await assert.rejects(httpCall(who, endpoint, { action: "operations" }), { code: "permission-denied" });
  }
  await assert.rejects(httpCall("A", endpoint, { action: "detail", draftId: otherDraft }), { code: "permission-denied" });
  await assert.rejects(httpCall("D", endpoint, { action: "detail", draftId: ownDraft }), { code: "permission-denied" });
  await assert.rejects(httpCall("A", endpoint, { action: "operations", therapistId: "therapist-d" }), { code: "invalid-argument" });

  await login(page);
  await page.getByRole("link", { name: "Mis ingresos QA" }).click();
  await expect(page.getByRole("heading", { name: "Mis ingresos y liquidaciones QA" })).toBeVisible();
  await expect(page.getByText("Pendiente de confirmación", { exact: true })).toBeVisible();
  await expect(page.getByText("Retenido", { exact: true })).toBeVisible();
  await expect(page.getByText("Disponible", { exact: true })).toHaveCount(2);
  await expect(page.getByText(/foreign-private-33|CLINICO-NO-MOSTRAR/)).toHaveCount(0);
  await expect(page.getByText(/Descuento de pasarela.*3\.67/)).toBeVisible();
  await page.getByRole("button", { name: "Ver liquidación" }).first().click();
  await expect(page.getByRole("dialog").getByText(/Fecha esperada \d{4}-/)).toBeVisible();
  await expect(page.getByRole("dialog").getByText("Constancia financiera de pago simulado")).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Cerrar" }).click();
  await adminPayment(context, now, ownDraft);

  await page.getByRole("tab", { name: "Historial de liquidaciones" }).click();
  await expect(page.getByText("Pagado en simulación", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ver liquidación" }).click();
  const detail = page.getByRole("dialog");
  await expect(detail.getByText("Constancia financiera de pago simulado")).toBeVisible();
  await expect(detail.getByText("Documento no tributario de QA")).toBeVisible();
  await expect(detail.getByText(/206\.19/).first()).toBeVisible();
  await expect(detail.getByText(/qa-banco-privado|qa-constancia-privada|CLINICO-NO-MOSTRAR/)).toHaveCount(0);

  const normalized = await httpCall("A", endpoint, { action: "detail", draftId: ownDraft });
  expect(JSON.stringify(normalized)).not.toMatch(/qa-banco-privado|qa-constancia-privada|patient-b|review-admin/);
  const loginToken = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic-only", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "professional-a@example.test", password, returnSecureToken: true }),
  });
  const { idToken } = await loginToken.json();
  const direct = await fetch(`http://127.0.0.1:8189/v1/projects/demo-lurems-followup/databases/(default)/documents/settlement_33_drafts_qa/${ownDraft}`,
    { headers: { Authorization: `Bearer ${idToken}` } });
  expect(direct.status).toBe(403);

  await db.doc("appointment_closure_23_qa/income-normal").update({ reason: "patient_dispute" });
  await detail.getByRole("button", { name: "Actualizar detalle" }).click();
  await expect(detail.getByText(/Ajuste en revisión/)).toBeVisible();
  await expect(detail.getByText("Constancia financiera de pago simulado")).toBeVisible();
  await db.doc("therapists/therapist-a").update({ activo: false });
  await assert.rejects(httpCall("A", endpoint, { action: "detail", draftId: ownDraft }), { code: "permission-denied" });
  expect((await db.collection("professional_transfers").get()).empty).toBe(true);
});

test("flag off hides the income entry point and denies the callable", async ({ page }) => {
  test.skip(enabled);
  let requests = 0;
  page.on("request", request => { if (request.url().endsWith(endpoint)) requests++; });
  await login(page);
  await expect(page.getByRole("heading", { name: "Agenda del psicólogo" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Mis ingresos QA" })).toHaveCount(0);
  expect(requests).toBe(0);
  await assert.rejects(httpCall("A", endpoint, { action: "operations" }), { code: "failed-precondition" });
});
