import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeTherapyListRoute, canUseNewTherapyQuote, isActiveTherapyLimitError,
  resolveSignedInDestination, surveyTherapyNotice,
} from "../../src/utils/patientTherapyEntry.js";

const active = { id: "a", estado: "activo" };
const exploratory = { id: "b", estado: "activo", etapaTerapeutica: "exploracion" };
const paused = { id: "pause", estado: "pausado" };

test("default sign-in only opens survey after a successful read showing zero active therapies", async () => {
  const probe = (readTherapies) => resolveSignedInDestination({ defaultRoute: "/dashboard", isPatient: true, readTherapies });
  assert.equal(await probe(async () => [paused]), "/encuesta");
  for (const rows of [[active], [exploratory], [active, exploratory], [active, exploratory, { ...active, id: "c" }]]) {
    assert.equal(await probe(async () => rows), "/dashboard");
  }
  assert.equal(await probe(async () => { throw new Error("offline"); }), "/dashboard");
});

test("sign-in preserves explicit local destinations, role-specific destinations and onboarding", async () => {
  const readTherapies = () => assert.fail("An explicit route or non-patient flow must not query therapies");
  assert.equal(await resolveSignedInDestination({ defaultRoute: "/dashboard", requestedRoute: "/encuesta?manual=1", isPatient: true, readTherapies }), "/encuesta?manual=1");
  assert.equal(await resolveSignedInDestination({ defaultRoute: "/dashboard", isPatient: false, readTherapies }), "/dashboard");
  for (const defaultRoute of ["/onboarding/paciente", "/onboarding/psicologo/pendiente", "/psicologo/sesiones"]) {
    assert.equal(await resolveSignedInDestination({ defaultRoute, isPatient: true, readTherapies }), defaultRoute);
  }
});

test("survey notice excludes inactive therapies and points to one exact therapy or the plural list", () => {
  assert.equal(surveyTherapyNotice([paused]), null);
  assert.deepEqual(surveyTherapyNotice([active, paused]), {
    message: "Ya tienes una terapia activa.", label: "Ver mi terapia",
    to: { name: "terapiadetail", query: { id: "a", contextMode: "patient" } },
  });
  assert.deepEqual(surveyTherapyNotice([active, exploratory]), {
    message: "Tienes 2 terapias activas.", label: "Ver mis terapias", to: activeTherapyListRoute,
  });
});

test("new-therapy quote requires capability or verified absence of competing active therapies", async () => {
  assert.equal(await canUseNewTherapyQuote({ quote: { startNewTherapySupported: true }, readTherapies: () => assert.fail("No fallback read needed") }), true);
  assert.equal(await canUseNewTherapyQuote({ quote: {}, readTherapies: async () => [paused] }), true);
  assert.equal(await canUseNewTherapyQuote({ quote: {}, readTherapies: async () => [active] }), false);
  assert.equal(await canUseNewTherapyQuote({ quote: {}, readTherapies: async () => { throw new Error("offline"); } }), false);
  assert.equal(isActiveTherapyLimitError({ code: "functions/failed-precondition", details: { reason: "active-therapy-limit" } }), true);
  assert.equal(isActiveTherapyLimitError({ code: "functions/permission-denied", details: { reason: "active-therapy-limit" } }), false);
});
