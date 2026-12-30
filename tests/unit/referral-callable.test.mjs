import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("registration sends the same referral and consent to the definitive callable on Vercel and locally", async () => {
  const source = readFileSync(new URL("../../src/services/onboardingService.js", import.meta.url), "utf8")
    .replace(/^import[^;]+;\s*/gm, "")
    .replace(/^export /gm, "");
  for (const hostname of ["psico-found-frontend.vercel.app", "127.0.0.1"]) {
    const calls = [];
    const httpsCallable = (_functions, name) => async data => {
      calls.push({name, data});
      return {data: {nextRoute: "/onboarding/paciente"}};
    };
    const service = new Function("getFunctions", "httpsCallable", "app", "window", source + "\nreturn {finalizeRegistration};")(
      () => ({}), httpsCallable, {}, {location: {hostname}});
    const data = {intent: "patient", referral: "a".repeat(43), legalAccepted: true,
      legalVersion: "synthetic", termsUrl: "https://example.test/terms", privacyUrl: "https://example.test/privacy"};
    assert.deepEqual(await service.finalizeRegistration(data), {nextRoute: "/onboarding/paciente"});
    assert.deepEqual(calls, [{name: "finalizeRegistration", data}]);
  }
});
