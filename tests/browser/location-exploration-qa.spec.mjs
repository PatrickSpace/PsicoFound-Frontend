import { expect, test } from "@playwright/test";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { accounts, password } from "../helpers/followup-fixtures.mjs";
import { httpCall, seedPatient } from "../helpers/patient-http.mjs";

const therapistId = "therapist-a";
const selection = rateId => ({ rateId, rateVersion: 1 });
const offer = (regular, exploratory) => ({ ...selection(regular), exploratory: selection(exploratory) });

async function login(page, who, mode, path) {
  await page.goto("/login");
  await page.evaluate(value => localStorage.setItem("psicofound-active-mode", value), mode);
  await page.reload();
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(`${accounts[who].uid}@example.test`);
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  if (mode === "psychologist") {
    await page.goto("/configuracion");
    await page.getByLabel("Vista activa").locator("xpath=ancestor::div[contains(@class, 'v-field')][1]").click();
    await page.getByRole("option", { name: "Psicólogo" }).click();
  }
  await page.goto(path);
}

test("a stale exploratory city-office quote can be reviewed again in place", async ({ page, context, browser }, testInfo) => {
  test.skip(process.env.RUN_LOCATION_EXPLORATION_QA !== "true");
  await context.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1"
    ? route.continue() : route.abort());
  await page.clock.setFixedTime(new Date("2099-01-15T12:00:00Z"));
  const db = adminFirestore.getFirestore(await seedPatient());
  await db.doc("profiles/patient-b").update({ modalidad: "presencial" });
  await db.doc("therapists/therapist-a").update({ modalidades: ["Híbrido", "Presencial", "Remoto"] });
  const tariffs = [
    ["centro-regular", "Regular Centro", 14500], ["centro-explora", "Exploratoria Centro", 7500],
    ["centro-nueva", "Exploratoria Centro revisada", 8200], ["sur-regular", "Regular Sur", 15500],
    ["sur-explora", "Exploratoria Sur", 8500], ["online-regular", "Regular online", 10500],
    ["online-explora", "Exploratoria online", 6500],
  ];
  for (const [id, name, amountMinor] of tariffs) {
    await db.doc(`payment_rates/${id}`).set({ active: true, isTest: false, name, amountMinor,
      currency: "PEN", version: 1, platformPercent: 30, psychologistPercent: 70,
      paymentUrl: "https://example.test/synthetic" });
  }
  const offices = [
    { id: "centro", name: "Sede Centro", address: "Av. Ficticia 10", district: "Jesús María",
      ...offer("centro-regular", "centro-explora") },
    { id: "sur", name: "Sede Sur", address: "Calle Ficticia 10", district: "Lince",
      ...offer("sur-regular", "sur-explora") },
  ];
  const saveOffers = (expectedVersion, values = offices) => httpCall("A", "managePsychologistBookingOffers", {
    action: "save", therapistId, expectedVersion, offices: values, online: offer("online-regular", "online-explora"),
  });
  expect((await saveOffers(0)).version).toBe(1);
  const open = async (key, hour, modality) => {
    const response = await httpCall("A", "manageAvailability", {
      action: "create", mode: "psychologist", therapistId, date: "2099-01-15",
      startTime: hour, timeZone: "America/Lima", modality, bookingOfferKey: key, requestId: `qa-location-${key}`,
    });
    return response.id;
  };
  const center = await open("centro", "10:00", "Presencial");
  const south = await open("sur", "14:00", "Presencial");
  const online = await open("online", "16:00", "Remoto");
  await login(page, "B", "patient", "/elegirterapeuta");
  await page.getByRole("textbox", { name: "Distrito para atención presencial", exact: true }).fill("Jesus Maria");
  await page.getByRole("button", { name: "Filtrar", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /Mostrando horarios presenciales/ })).toBeVisible();
  await page.getByRole("button", { name: "Agendar cita", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: /10:00 · hora de Lima/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /14:00|16:00/ })).toHaveCount(0);
  const quote = dialog.getByRole("button", { name: "Revisar cotización", exact: true });
  await quote.click();
  const price = dialog.locator(".booking-quote");
  await expect(price).toContainText("Sede Centro · Av. Ficticia 10");
  await expect(price).toContainText("Exploratoria Centro");
  await expect(price).toContainText(/75[.,]00/);
  const revised = [{ ...offices[0], exploratory: selection("centro-nueva") }, offices[1]];
  expect((await saveOffers(1, revised)).version).toBe(2);
  const confirm = dialog.getByRole("button", { name: "Confirmar reserva", exact: true });
  const rejection = page.waitForResponse(response => response.url().endsWith("/reserveAppointment"));
  await confirm.click();
  expect((await (await rejection).json()).error.status).toBe("ABORTED");
  expect((await db.collection("citas").where("availabilitySlotId", "==", center).get()).empty).toBe(true);
  // The same dialog must let the patient review the new price explicitly.
  await expect(dialog.getByRole("alert").filter({ hasText: "La tarifa cambió" })).toBeVisible();
  await expect(quote).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await quote.click();
  await expect(price).toContainText("Exploratoria Centro revisada");
  await expect(price).toContainText(/82[.,]00/);
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  const matching = await db.collection("citas").where("availabilitySlotId", "==", center).get();
  expect(matching.size).toBe(1);
  const saved = matching.docs[0];
  const appointment = saved.data();
  expect(appointment.tipoSesion).toBe("exploracion");
  expect(appointment.paymentSnapshot.amountMinor).toBe(8200);

  // Synthetic confirmed appointment and presence exercise the real QA closure.
  const therapy = db.doc(`terapias/${appointment.terapiaId}`);
  const start = Math.floor(Date.now() / 60_000) * 60_000 - 60_000;
  const remove = adminFirestore.FieldValue.delete();
  await saved.ref.update({ estado: "confirmada", startAt: adminFirestore.Timestamp.fromMillis(start),
    startAtIso: remove, fecha: remove, hora: remove, date: remove, startTime: remove });

  for (const [who, mode] of [["A", "psychologist"], ["B", "patient"]]) {
    await httpCall(who, "manageAppointmentPresence23", {
      appointmentId: saved.id, mode, action: "present", expectedStartAtMs: start,
    });
  }
  await httpCall("A", "manageAppointmentClosure23", {
    appointmentId: saved.id, mode: "psychologist", action: "declare", expectedVersion: 1,
  });
  expect((await saved.ref.get()).get("estado")).toBe("confirmada");
  const otherQuote = await httpCall("B", "getBookingQuote", {
    therapistId, therapyId: "b-active", availabilitySlotId: south,
  });
  expect(otherQuote.amountMinor).toBe(15500);
  const finished = await httpCall("B", "manageAppointmentClosure23", {
    appointmentId: saved.id, mode: "patient", action: "confirm",
  });
  expect(finished.state).toBe("eligible");
  expect((await saved.ref.get()).get("estado")).toBe("realizada");
  const professionalContext = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  try {
    await professionalContext.route("**/*", route => new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue() : route.abort());
    const pro = await professionalContext.newPage();
    await login(pro, "A", "psychologist", `/terapiadetail?id=${therapy.id}&contextMode=psychologist`);
    await pro.getByLabel("Tipo de terapia acordado").fill("Enfoque de prueba");
    await pro.getByRole("button", { name: "Terminar exploración", exact: true }).click();
    await expect(pro.getByText("Terapia regular", { exact: true }).first()).toBeVisible();
  } finally {
    await professionalContext.close();
  }
  const quoteFor = slot => httpCall("B", "getBookingQuote", { therapistId, therapyId: therapy.id, availabilitySlotId: slot });
  expect((await quoteFor(south)).amountMinor).toBe(15500);
  expect((await quoteFor(online)).amountMinor).toBe(10500);
  expect((await saved.ref.get()).get("paymentSnapshot.amountMinor")).toBe(8200);
});
