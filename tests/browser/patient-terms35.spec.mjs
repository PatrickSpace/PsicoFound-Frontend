import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { httpCall, seedPastAppointment, seedPatient, seedSlots } from "../helpers/patient-http.mjs";

const enabled = process.env.ENABLE_PATIENT_TERMS_35_QA === "true";
const callable = "managePatientTerms35";
const blocked = { details: { reason: "patient_terms_35_required" } };

test("patient terms preserve copies, contracted visits and independent permissions", async ({ page, context }, info) => {
  test.skip(process.env.RUN_PATIENT_TERMS_35_QA !== "true");
  await context.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1"
    ? route.continue() : route.abort());
  const db = adminFirestore.getFirestore(await seedPatient());
  const policy = db.doc("patient_terms_35_qa_policy/current");
  await policy.set({ version: "qa-v1" });
  const slotDate = await seedSlots(db);
  const past = await seedPastAppointment(db, "confirmada");
  Object.assign(past, { fecha: slotDate, hora: "08:00", startAtIso: `${slotDate}T13:00:00.000Z`,
    paymentStatus: "confirmed" });
  await db.doc("citas/past-open").set(past);
  await db.doc("terapias/b-active").update({ citas: [past] });
  await db.doc("payment_operations/past-open").update({ status: "confirmed" });
  for (const version of ["qa-v1", "qa-v2"]) {
    await db.doc(`patient_terms_35_qa_receipts/patient-b/revisions/${version}`).delete();
  }
  const calls = [];
  page.on("request", (request) => {
    if (request.url().endsWith(`/${callable}`)) calls.push(request.method());
  });

  await page.goto("/login");
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(accounts.B.uid + "@example.test");
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto("/iniciarencuesta");
  const receiptRef = db.doc("patient_terms_35_qa_receipts/patient-b/revisions/qa-v1");
  const survey = () => httpCall("B", "startProfileChatConversation", {});
  const accept = (document) => httpCall("B", callable, {
    action: "accept", version: document.version, digest: document.digest, accepted: true,
  });

  if (!enabled) {
    await expect(page).toHaveURL(/\/iniciarencuesta$/);
    await expect(page.getByText("Revisar términos")).toHaveCount(0);
    expect(calls).toHaveLength(0);
    await expect(survey()).resolves.toHaveProperty("sessionId");
    await expect(httpCall("B", callable, { action: "status" })).rejects.toMatchObject({
      details: { reason: "patient_terms_35_disabled" },
    });
    expect((await receiptRef.get()).exists).toBe(false);
    return;
  }

  await expect(page.getByRole("heading", { name: "Términos simulados del paciente" })).toBeVisible();
  const confirm = page.getByRole("button", { name: "Confirmar aceptación" });
  await expect(confirm).toBeDisabled();
  await expect(survey()).rejects.toMatchObject(blocked);
  const booking = () => httpCall("B", "reserveAppointment", {
    mode: "patient", requestId: "terms35-new", terapeutaId: "therapist-a", terapiaId: "b-active",
    availabilitySlotId: "review-ten", shareSurveyHistoryConsent: true,
  });
  await expect(booking()).rejects.toMatchObject(blocked);
  await expect(httpCall("review-admin", callable, { action: "status", uid: accounts.B.uid }))
    .rejects.toMatchObject({ code: "permission-denied" });
  const initial = await httpCall("B", callable, { action: "status" });
  await expect(accept({ ...initial.document, digest: "wrong" })).rejects.toMatchObject({ code: "aborted" });

  await page.getByRole("checkbox", { name: /He leído y acepto/ }).check();
  await confirm.click();
  await expect(page.getByText("Tu aceptación está vigente.")).toBeVisible();
  const stored = (await receiptRef.get()).data();
  expect(stored).toMatchObject({ actorUid: accounts.B.uid, version: "qa-v1", digest: initial.document.digest });
  await Promise.all([accept(initial.document), accept(initial.document)]);
  expect((await receiptRef.get()).data()).toEqual(stored);
  const other = await httpCall("C", callable, { action: "status", uid: accounts.B.uid });
  expect(other.receipts).toEqual([]);
  const signIn = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic-only", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `${accounts.B.uid}@example.test`, password, returnSecureToken: true }),
  });
  expect(signIn.ok).toBe(true);
  const { idToken } = await signIn.json();
  const endpoint = "http://127.0.0.1:8189/v1/projects/demo-lurems-followup/databases/(default)/documents";
  const headers = { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
  const receiptUrl = `${endpoint}/${receiptRef.path}`;
  expect((await fetch(receiptUrl, { headers })).status).toBe(403);
  expect((await fetch(receiptUrl, { method: "PATCH", headers, body: "{}" })).status).toBe(403);
  await expect(survey()).resolves.toHaveProperty("sessionId");

  await policy.set({ version: "qa-v1-editorial" });
  expect((await httpCall("B", callable, { action: "check" })).accepted).toBe(true);
  expect((await receiptRef.get()).data()).toEqual(stored);
  await policy.set({ version: "qa-v2" });
  await expect(survey()).rejects.toMatchObject(blocked);
  await expect(booking()).rejects.toMatchObject(blocked);
  await expect(accept(initial.document)).rejects.toMatchObject({ code: "aborted" });
  await page.getByRole("link", { name: "Ir a mis sesiones" }).click();
  await expect(page).toHaveURL(/\/sesiones$/);
  await expect(page.getByRole("heading", { name: "Mis sesiones" })).toBeVisible();
  await expect(page.getByText(/No tienes una próxima sesión agendada/)).toHaveCount(0);
  await expect(page.getByText("Hay cambios sustanciales en los términos de prueba.")).toBeVisible();
  expect((await db.doc("citas/past-open").get()).data()).toEqual(past);

  await page.getByRole("link", { name: "Revisar términos" }).click();
  await expect(page.getByText(/Hay un cambio sustancial/)).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Descargar copia qa-v1", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("terminos-prueba-qa-v1.txt");
  expect(await readFile(await file.path(), "utf8")).toContain(initial.document.content);
  await page.getByRole("checkbox", { name: /He leído y acepto/ }).check();
  await confirm.click();
  await expect(page.getByRole("button", { name: "Descargar copia qa-v2", exact: true })).toBeVisible();
  await expect(survey()).resolves.toHaveProperty("sessionId");
  if (info.project.name === "mobile") return;
  const quote = await httpCall("B", "getBookingQuote", { therapistId: "therapist-a" });
  // The contracted appointment is still visible. Finish the synthetic visit
  // before exercising the unrelated rule that allows a new reservation.
  const completed = { ...past, estado: "realizada" };
  await db.doc("citas/past-open").set(completed);
  await db.doc("terapias/b-active").update({ citas: [completed] });
  const bookingResult = await httpCall("B", "reserveAppointment", {
    mode: "patient", requestId: "terms35-new", terapeutaId: "therapist-a", terapiaId: "b-active",
    availabilitySlotId: "review-ten", shareSurveyHistoryConsent: true, quoteId: quote.quoteId,
  });
  expect(bookingResult).toHaveProperty("appointmentId");
  await db.doc(`citas/${bookingResult.appointmentId}`).delete();
});
