import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test, expect } from "@playwright/test";
import { adminAuth, adminFirestore } from "../helpers/admin-sdk.mjs";
import { password } from "../helpers/followup-fixtures.mjs";
import { httpCall, seedPatient } from "../helpers/patient-http.mjs";

const professional = "qa-agreement37-owner";
const endpoint = "manageFormalization37Agreement";
const path = "/onboarding/psicologo/pendiente";
const enabled = process.env.ENABLE_FORMALIZATION_37_QA === "true";
const call = (action, fields) => httpCall(professional, endpoint, { action, ...fields });
const acceptance = ({ version, integrity }) => ({ version, integrity, confirmed: true });

async function seed(context) {
  await context.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1"
    ? route.continue() : route.abort());
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  await adminAuth.getAuth(app).createUser({ uid: professional, password,
    email: professional + "@example.test", emailVerified: true });
  const patient = (await db.doc("users/patient-b").get()).data();
  await db.doc(`users/${professional}`).set({
    roles: [], independentProfiles: true, accountStatus: "active",
    registrationIntent: "psychologist", professionalAccessStatus: "not_requested",
    patientOnboardingStatus: "not_started", legalAcceptance: patient.legalAcceptance,
    nombre: "Profesional de prueba",
  });
  const { request } = await httpCall(professional, "submitPsychologistApplication", {
    professionalName: "Profesional de prueba", professionalSummary: "Perfil ficticio QA",
    licenseNumber: "QA-37", country: "Perú", specialties: ["Ansiedad"],
    approaches: ["Cognitivo"], modalities: ["Remoto"],
  });
  return { db, reference: request.id };
}

async function login(page) {
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(professional + "@example.test");
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(path);
}

async function readPublicProfile(reference) {
  const signIn = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "patient-b@example.test", password, returnSecureToken: true }),
  });
  assert.ok(signIn.ok);
  const { idToken } = await signIn.json();
  const db = `http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/demo-lurems-followup/databases/(default)/documents`;
  const suffix = reference ? "/" + reference : "";
  return (await fetch(`${db}/therapists${suffix}`, {
    headers: { Authorization: "Bearer " + idToken },
  })).status;
}

test("professional QA acceptance, download and version change", async ({ page, context }) => {
  test.skip(process.env.RUN_FORMALIZATION_37_BROWSER_QA !== "true");
  test.setTimeout(120_000);
  const { db, reference } = await seed(context);
  await login(page);
  if (!enabled) {
    await expect(page.getByRole("heading", { name: "Tu solicitud está en revisión" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Aceptar versión de prueba" })).toHaveCount(0);
    await assert.rejects(call("status"), { code: "failed-precondition" });
    return;
  }
  const policy = db.doc("formalization_37_agreement_policy_qa/current");
  const form = db.doc(`professional_formalization_37_qa/${reference}`);
  const profile = db.doc(`therapists/${reference}`);
  await policy.set({ synthetic: true, enabled: true, version: "qa-v1" });
  await expect(page.getByText("Revisión documental pendiente de aprobación.")).toBeVisible();
  await assert.rejects(call("accept", { version: "qa-v1", integrity: "0".repeat(64), confirmed: true }),
    { code: "failed-precondition" });
  await assert.rejects(httpCall("B", endpoint, { action: "copy", version: "qa-v1" }),
    { code: "permission-denied" });
  assert.equal((await profile.get()).exists, false);

  const { checks } = (await form.get()).data();
  const names = Object.keys(checks);
  await db.doc("formalization_37_reviewers_qa/review-admin").set({ enabled: true });
  await db.doc(`professional_formalization_37_evidence_qa/${reference}`).set({
    synthetic: true, uid: professional, reference, checks: Object.fromEntries(names.map(check =>
      [check, { source: "qa_manual_record", outcome: "approve", observedAtMs: Date.now() }])),
  });
  let reviewed = { version: 0 };
  for (const check of names) {
    for (const transition of ["begin", "approve"]) {
      reviewed = await httpCall("review-admin", "manageFormalization37Qa", {
        action: "record", reference, check, transition, version: reviewed.version,
      });
    }
  }
  assert.equal(reviewed.status, "approved");
  assert.equal((await form.collection("audit").get()).size, 16);
  await page.getByRole("button", { name: "Actualizar acuerdo" }).click();
  await expect(page.getByText(/SIN VALOR CONTRACTUAL/)).toBeVisible();
  const accept = page.getByRole("button", { name: "Aceptar versión de prueba" });
  await expect(accept).toBeDisabled();
  const consent = page.getByRole("checkbox", { name: /Leí el acuerdo y sus anexos/ });
  const v1 = (await call("status")).agreement;
  await consent.check();
  await accept.click();
  await expect(page.getByText("Aceptación de prueba registrada.")).toBeVisible();
  const receipt = await call("copy", { version: "qa-v1" });
  assert.equal(receipt.integrity, createHash("sha256").update(receipt.text).digest("hex"));
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Descargar copia qa-v1" }).click();
  assert.equal((await downloading).suggestedFilename(), "acuerdo-prueba-qa-v1.txt");
  const replay = await Promise.all([call("accept", acceptance(v1)), call("accept", acceptance(v1))]);
  assert.deepEqual(replay[0], replay[1]);
  assert.equal((await form.collection("agreement_receipts").get()).size, 1);
  assert.equal((await profile.get()).get("activo"), true);
  assert.equal((await profile.get()).get("acceptingBookings"), false);
  assert.equal(await readPublicProfile(reference), 200);

  const existing = db.doc("citas/formalization37-existing-booking");
  await existing.set({ estado: "confirmada", pacienteUid: "patient-b", terapeutaId: reference });
  const bookedBefore = await existing.get();
  await policy.update({ version: "qa-v2" });
  await assert.rejects(call("accept", acceptance(v1)), { code: "failed-precondition" });
  assert.equal(await readPublicProfile(reference), 403);
  assert.equal(await readPublicProfile(), 403);
  assert.equal((await httpCall(professional, "getProfessionalSetup", {})).formalizationAgreementPending, true);
  await db.doc("terapias/formalization37-open").set({
    estado: "activo", pacienteUid: "patient-b", terapeutaId: reference, citas: [],
  });
  const contractRequired = { code: "failed-precondition", details: { reason: "formalization_37_agreement_required" } };
  await assert.rejects(httpCall("B", "getBookingQuote", { therapistId: reference }), contractRequired);
  await assert.rejects(httpCall("B", "reserveAppointment", {
    mode: "patient", terapeutaId: reference, terapiaId: "formalization37-open",
    requestId: "formalization37-outdated",
  }), contractRequired);
  await page.getByRole("button", { name: "Actualizar acuerdo" }).click();
  await expect(page.getByText(/Versión: qa-v2/)).toBeVisible();
  await expect(accept).toBeDisabled();
  const v2 = (await call("status")).agreement;
  await consent.check();
  await Promise.all([accept.click(), call("accept", acceptance(v2))]);
  await expect(page.getByText("Aceptación de prueba registrada.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Descargar copia qa-v1" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Descargar copia qa-v2" })).toBeVisible();
  assert.equal(await readPublicProfile(reference), 200);
  assert.equal((await form.collection("agreement_receipts").get()).size, 2);
  assert.deepEqual((await existing.get()).updateTime, bookedBefore.updateTime);

  const Timestamp = adminFirestore.Timestamp;
  const license = (await form.get()).get("license37");
  assert.equal(license.outcome, "valid");
  const current = Date.now();
  await form.update({ "license37.expiresAt": Timestamp.fromMillis(current - 1) });
  assert.equal(await readPublicProfile(reference), 403);
  const expired = { code: "failed-precondition", details: { reason: "formalization_37_license_expired" } };
  await assert.rejects(httpCall("B", "getBookingQuote", { therapistId: reference }), expired);
  const booking = { mode: "patient", terapeutaId: reference, terapiaId: "formalization37-open",
    requestId: "formalization37-license-expired" };
  await assert.rejects(httpCall("B", "reserveAppointment", booking), expired);
  assert.deepEqual((await existing.get()).updateTime, bookedBefore.updateTime);

  const fixture = db.doc(`formalization_37_license_evidence_qa/${reference}`);
  const review = (outcome, version) => httpCall("review-admin", "manageFormalization37Qa", {
    action: "license", reference, outcome, version,
  });
  for (const [outcome, version] of [["valid", 1], ["lost", 2]]) {
    await fixture.set({ synthetic: true, source: "qa_manual_license", uid: professional,
      reference, version, outcome, observedAtMs: Date.now() });
    const [first, repeat] = await Promise.all([review(outcome, version), review(outcome, version)]);
    assert.deepEqual(first.license, repeat.license);
    assert.equal(first.license.status, outcome === "valid" ? "current" : "lost");
    assert.equal(await readPublicProfile(reference), outcome === "valid" ? 200 : 403);
  }
  const care = db.doc("citas/formalization37-care");
  await care.set({ estado: "confirmada", pacienteUid: "patient-b", terapeutaId: reference,
    terapiaId: "formalization37-open", meetingUrl: "https://example.test/qa-session" });
  await assert.rejects(httpCall("B", "getFormalization37Meeting", { appointmentId: care.id }), {
    code: "failed-precondition", details: { reason: "formalization_37_license_lost" },
  });
  await assert.rejects(httpCall("C", "getFormalization37Meeting", { appointmentId: care.id }),
    { code: "permission-denied" });
  const reviewQueue = await httpCall("review-admin", "manageFormalization37Qa", { action: "care", reference });
  assert.ok(reviewQueue.records.some(row => row.reference === existing.id));
  assert.deepEqual((await existing.get()).updateTime, bookedBefore.updateTime);
  assert.equal((await form.collection("license_audit").get()).size, 2);
});
