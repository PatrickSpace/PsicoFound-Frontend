import { test, expect } from "@playwright/test";
import { adminFirestore } from "../helpers/admin-sdk.mjs";
import { accounts, password, seedFollowup } from "../helpers/followup-fixtures.mjs";

let db;
test.beforeEach(async ({ context }) => {
  db = adminFirestore.getFirestore(await seedFollowup());
  await context.route("**/*", (route) => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
});

async function openDashboard(page, account = accounts.B) {
  await page.goto("/login?redirect=%2Fdashboard");
  await page.getByRole("textbox", { name: "Correo", exact: true }).fill(`${account.uid}@example.test`);
  await page.getByRole("textbox", { name: "Contraseña", exact: true }).fill(password);
  await page.getByRole("button", { name: "Iniciar Sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: /Bienvenido/ })).toBeVisible();
}

async function setTherapy(page, id) {
  await page.getByRole("combobox", { name: "Terapia", exact: true }).locator("..").click();
  await page.getByRole("option", { name: new RegExp(`· ${id}$`) }).click();
}

test("patient dashboard: scoped sessions, verified goals and hidden tools", async ({ page }) => {
  test.setTimeout(120_000);
  const active = { terapiaId: "b-active", pacienteUid: accounts.B.uid, terapeutaId: "therapist-a" };
  const old = { ...active, terapiaId: "b-old" };
  for (const [owner, id, fecha, hora, estado] of [
    [active, "active-future", "2099-11-22", "11:45", "confirmada"],
    [active, "active-cancelled", "2099-11-19", "07:30", "cancelada"],
    [active, "active-realized", "2026-09-21", "09:00", "realizada"],
    [active, "active-unresolved", "2099-02-30", "09:00", "pendiente"],
    [old, "old-future", "2099-11-20", "08:15", "confirmada"],
    [old, "old-realized", "2026-09-24", "08:00", "completada"],
  ]) {
    const record = { ...owner, citaId: id, fecha, hora, estado, modalidad: "Presencial" };
    await db.doc(`citas/${id}`).set(record);
    if (estado === "confirmada") {
      await db.doc(`terapias/${owner.terapiaId}`).update({ citas: adminFirestore.FieldValue.arrayUnion(record) });
    }
  }
  await db.doc("citas/another-patient").set({ ...active, pacienteUid: accounts.C.uid,
    fecha: "2099-11-01", hora: "12:00", estado: "confirmada" });
  for (const [id, extra] of [
    ["explicit-active", { status: "active", progress: 100 }],
    ["explicit-achieved", { status: "achieved", progress: 40 }],
    ["percentage-only", { progress: 100 }],
    ["future-long-term", { goalType: "long_term", status: "active" }],
  ]) {
    await db.doc(`therapy_goals/${id}`).set({ ...active, title: id, ...extra });
  }
  await db.doc("longitudinal_history/dashboard-exercise").set({ ...active,
    sourceType: "exercise", eventType: "exercise_assigned", title: "Ejercicio histórico conservado",
    occurredAt: "2026-11-22T10:00:00Z" });

  await openDashboard(page);
  const next = page.getByTestId("dashboard-next-session");
  const progress = page.getByTestId("dashboard-progress");
  await expect(page.getByRole("combobox", { name: "Terapia" })).toHaveValue(/b-active/);
  await expect(next.getByTestId("dashboard-next-date")).toHaveText("2099-11-22 · 11:45 · hora de Lima");
  await expect(progress.getByTestId("dashboard-completed-sessions")).toHaveText("2");
  await expect(progress.getByTestId("dashboard-registered-goals")).toHaveText("3");
  await expect(progress.getByTestId("dashboard-active-goals")).toHaveText("1 en curso");
  await expect(progress.getByTestId("dashboard-achieved-goals")).toHaveText("1 logradas");
  expect(await next.evaluate((node) => node.getBoundingClientRect().top))
    .toBeLessThan(await progress.evaluate((node) => node.getBoundingClientRect().top));
  await expect(page.getByText("Herramientas aprendidas", { exact: true })).toHaveCount(0);

  const more = page.getByRole("button", { name: "Más", exact: true });
  const mobile = await more.isVisible();
  if (mobile) await more.click();
  for (const path of ["/dashboard", "/sesiones", "/registro-emocional", "/progreso", "/historial"]) {
    await expect(page.locator(`a[href="${path}"]:visible`).first()).toBeVisible();
  }
  await expect(page.locator('a[href^="/herramientas"]')).toHaveCount(0);
  if (mobile) await more.click();

  await setTherapy(page, "b-other");
  await expect(next).toContainText("Sin próxima sesión agendada");
  await expect(next.getByTestId("dashboard-next-date")).toHaveCount(0);
  await expect(progress.getByTestId("dashboard-registered-goals")).toHaveText("1");
  await setTherapy(page, "b-old");
  await expect(next.getByTestId("dashboard-next-date")).toHaveText("2099-11-20 · 08:15 · hora de Lima");
  await expect(progress.getByTestId("dashboard-completed-sessions")).toHaveText("2");
  await expect(progress.getByTestId("dashboard-registered-goals")).toHaveText("1");
  await expect(progress.getByTestId("dashboard-achieved-goals")).toHaveCount(0);
  await next.getByRole("link", { name: "Ir a Mis sesiones" }).click();
  await expect(page).toHaveURL(/\/sesiones\?therapyId=b-old/);
  await expect(page.locator('[data-care-appointment-id="old-future"]')).toBeVisible();
  await expect(page.locator('[data-care-appointment-id="active-future"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Ver todas las sesiones" })).toBeVisible();
  await page.getByRole("link", { name: "Ver todas las sesiones" }).click();
  await expect(page).toHaveURL(/\/sesiones$/);

  await page.goto("/dashboard");
  await setTherapy(page, "b-old");
  await progress.getByRole("link", { name: "Ver progreso" }).click();
  await expect(page).toHaveURL(/\/progreso\?contextMode=patient&therapyId=b-old/);
  await expect(page.getByTestId("goal-card")).toHaveCount(1);
  await expect(page.getByTestId("goal-card")).toContainText("Objetivo b-old");
  await expect(page.getByText("Herramientas aprendidas", { exact: true })).toHaveCount(0);
  await page.goto("/terapiadetail?id=b-active");
  await expect(page.getByRole("link", { name: "Objetivos de esta terapia" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ejercicios de esta terapia" })).toHaveCount(0);
  await page.goto("/historial");
  const history = page.getByTestId("history-event").filter({ hasText: "Ejercicio histórico conservado" });
  await expect(history).toBeVisible();
  await expect(history.getByRole("link", { name: "Consultar origen" })).toHaveCount(0);
  await page.goto("/herramientas?contextMode=psychologist");
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId("exercise-card")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test("patient dashboard: honest empty state with no therapy", async ({ page }) => {
  await openDashboard(page, accounts.X);
  await expect(page.getByRole("heading", { name: "Aún no tienes una terapia" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Encontrar terapeuta" })).toHaveAttribute("href", "/encuesta");
  await expect(page.getByTestId("dashboard-progress")).toHaveCount(0);
  await expect(page.getByTestId("dashboard-next-date")).toHaveCount(0);
});

test("patient dashboard: failed reads show errors instead of zero or empty totals", async ({ page }) => {
  for (const [file, declaration] of [
    ["citaService", "const appointments = query(collection"],
    ["followupService", "const read = fromServer ?"],
  ]) {
    await page.route(`**/src/services/${file}.js*`, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(declaration,
        `if (window.dashboardTestFailure) { throw new Error("Synthetic read error"); } ${declaration}`);
      await route.fulfill({ response, body });
    });
  }
  await page.addInitScript(() => { window.dashboardTestFailure = true; });
  await openDashboard(page);
  await expect(page.getByText("No pudimos cargar el horario de tus sesiones.")).toBeVisible();
  await expect(page.getByText("No pudimos verificar el recuento.")).toBeVisible();
  await expect(page.getByText("No pudimos cargar tus metas.")).toBeVisible();
  await expect(page.getByText("Sin próxima sesión agendada")).toHaveCount(0);
  await expect(page.getByTestId("dashboard-completed-sessions")).toHaveCount(0);
  await expect(page.getByTestId("dashboard-registered-goals")).toHaveCount(0);
  await page.evaluate(() => { window.dashboardTestFailure = false; });
  await page.getByRole("button", { name: "Reintentar metas" }).click();
  await expect(page.getByText("Aún no hay metas registradas.")).toBeVisible();
  await expect(page.getByTestId("dashboard-completed-sessions")).toHaveText("1");
});
