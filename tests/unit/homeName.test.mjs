import test from "node:test";
import assert from "node:assert/strict";
import { resolveHomeName } from "../../src/utils/homeName.js";

const context = { uid: "current", loadedForUid: "current", defaultName: "Nombre de Google" };

test("Home uses the login name by default when the profile has no saved name", () => {
  for (const profile of [null, {}, { nombre: "   " }]) {
    assert.equal(resolveHomeName({ ...context, profile }), "Nombre de Google");
  }
});

test("Home uses the current editable profile name instead of the login name", () => {
  const profile = { nombre: " Nombre guardado " };
  assert.equal(resolveHomeName({ ...context, profile }), "Nombre guardado");
  assert.equal(resolveHomeName({ ...context, profile: { nombre: "Nombre actualizado" } }), "Nombre actualizado");
});

test("Home never uses an obsolete profile from another signed-in account", () => {
  const profile = { nombre: "Otra cuenta" };
  assert.equal(resolveHomeName({ ...context, loadedForUid: "previous", profile }), "Nombre de Google");
  assert.equal(resolveHomeName({ uid: "", loadedForUid: "", profile, defaultName: "Usuario" }), "Usuario");
});
