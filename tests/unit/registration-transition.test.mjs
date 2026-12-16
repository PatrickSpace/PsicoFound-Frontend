import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { computed, reactive, ref, watch } from "vue";

function component(name, mocks, api) {
  const src = fs.readFileSync(new URL(`../../src/${name}`, import.meta.url), "utf8");
  const setup = src.split("<script setup>")[1].split("</script>")[0]
    .replace(/^import\s+[\s\S]*?\bfrom\s+"[^"]+";\s*/gm, "");
  return new Function(...Object.keys(mocks), setup + "\nreturn {" + api + "};")(...Object.values(mocks));
}

test("Google registration keeps recovery unmounted while its profile is pending and sends only the accepted legal version", async () => {
  const currentUser = reactive({ currentUser: null });
  const navigations = [];
  const router = { replace: async path => { navigations.push(path); } };
  const page = component("views/Auth/SingUp.vue", {
    computed, ref, useAuthStore: () => currentUser, useDisplay: () => ({ smAndDown: false }),
    useRoute: () => ({ query: {} }), useRouter: () => router,
  }, "showAccountAccess,setRegistrationPending,registrationError");

  const user = { uid: "synthetic", displayName: "Synthetic", providerData: [{ providerId: "google.com" }] };
  const auth = { currentUser: null };
  const legalConfig = reactive({ version: "accepted-v1", termsUrl: "terms-v1", privacyUrl: "privacy-v1" });
  let finishOAuth;
  let finishProfile;
  let profileStarted;
  const profile = new Promise(resolve => { profileStarted = resolve; });
  const form = component("components/auth/SignUpForm.vue", {
    computed, reactive, ref, watch, auth, legalConfig, hasPublishedLegalDocuments: ref(true),
    useRouter: () => router, useAppContextStore: () => ({ loadForUser: async () => {} }),
    defineEmits: () => (event, value) => {
      if (event === "registration-pending") page.setRegistrationPending(value);
      if (event === "registration-error") page.registrationError.value = value;
    },
    sessionStorage: { setItem() {}, removeItem() {} }, REGISTRATION_INTENT_STORAGE_KEY: "qa",
    REGISTRATION_INTENTS: { PATIENT: "patient", PSYCHOLOGIST: "psychologist" },
    clearRegistrationReferral() {}, registrationReferral: () => "",
    GoogleAuthProvider: class {},
    signInWithPopup: () => new Promise(resolve => { finishOAuth = resolve; }),
    finalizeRegistration(payload) {
      profileStarted(payload);
      return new Promise(resolve => { finishProfile = resolve; });
    },
  }, "registerWithGoogle,termsAccepted,registrationIntent");
  form.termsAccepted.value = true;
  form.registrationIntent.value = "psychologist";

  const request = form.registerWithGoogle();
  currentUser.currentUser = user;
  auth.currentUser = user;
  assert.equal(page.showAccountAccess.value, false);
  legalConfig.version = "not-accepted-v2";
  legalConfig.termsUrl = "terms-v2";
  finishOAuth({ user });
  assert.deepEqual(await profile, {
    intent: "psychologist", displayName: "Synthetic", legalAccepted: true,
    legalVersion: "accepted-v1", termsUrl: "terms-v1", privacyUrl: "privacy-v1",
  });
  assert.equal(page.showAccountAccess.value, false);
  finishProfile({ nextRoute: "/onboarding/psicologo" });
  await request;
  assert.deepEqual(navigations, ["/onboarding/psicologo"]);
});

test("a signed-in user on a fresh visit can still recover an incomplete registration", async () => {
  const user = { currentUser: { uid: "synthetic" } };
  const page = component("views/Auth/SingUp.vue", {
    computed, ref, useAuthStore: () => user, useDisplay: () => ({}), useRoute: () => ({ query: {} }),
    useRouter: () => ({}), safeReturnPath: () => "/", getUserById: async () => null,
  }, "showAccountAccess,handleAccessStatus,needsRecovery");
  assert.equal(page.showAccountAccess.value, true);
  await page.handleAccessStatus({ reason: "consent_required" });
  assert.equal(page.needsRecovery.value, true);
});
