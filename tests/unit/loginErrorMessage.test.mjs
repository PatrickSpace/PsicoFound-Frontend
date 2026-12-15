import assert from "node:assert/strict";
import test from "node:test";
import { loginErrorMessage } from "../../src/utils/loginErrorMessage.js";

test("Microsoft: explains popup cancellation, restriction and blocked windows", () => {
  assert.match(loginErrorMessage({ code: "auth/popup-closed-by-user" }, "microsoft"), /ventana de Microsoft se cerró/);
  assert.match(loginErrorMessage({ code: "auth/popup-blocked" }, "microsoft"), /ventanas emergentes.*Microsoft/);
  assert.match(loginErrorMessage({ code: "auth/operation-not-allowed" }, "microsoft"), /Microsoft todavía no está habilitado/);
  assert.match(loginErrorMessage({ code: "auth/unauthorized-domain" }, "microsoft"), /dirección no está autorizada/);
});

test("Microsoft: points users to the existing sign-in method without exposing details", () => {
  const error = { code: "auth/account-exists-with-different-credential", message: "private OAuth details" };
  const message = loginErrorMessage(error, "microsoft");
  assert.match(message, /método original/);
  assert.doesNotMatch(message, /private OAuth details/);
});

test("keeps provider-specific copy and password errors separate", () => {
  assert.match(loginErrorMessage({ code: "auth/popup-closed-by-user" }, "google"), /ventana de Google/);
  assert.match(loginErrorMessage({ code: "auth/invalid-credential" }), /correo o la contraseña/);
  assert.doesNotMatch(loginErrorMessage({ code: "auth/invalid-credential" }, "microsoft"), /la contraseña/);
});
