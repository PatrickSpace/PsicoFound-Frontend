const { test } = require("node:test");
const assert = require("node:assert/strict");
const { authorizeFoundation, DEMO_PROJECT } = require("../guard");

const env = {
  LUREMS_QA_FOUNDATION_ENABLED: "true",
  FUNCTIONS_EMULATOR: "true",
  GCLOUD_PROJECT: DEMO_PROJECT,
  FIRESTORE_EMULATOR_HOST: "127.0.0.1:8189",
  FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9199",
  LUREMS_QA_ALLOWLIST_JSON: '{"qa-patient":"patient","qa-psychologist":"psychologist","qa-operator":"operator"}',
};
const request = (role = "patient", uid = "qa-patient") => ({
  auth: { uid, token: { email_verified: true, luremsQaRole: role } },
  data: { action: "status" },
});

test("explicitly pairs each QA role with an authenticated synthetic UID", () => {
  for (const role of ["patient", "psychologist", "operator"]) {
    const uid = "qa-" + role;
    assert.deepEqual(authorizeFoundation(request(role, uid), env), { uid, role, action: "status" });
  }
});

test("disables hosted execution, missing flags, wrong projects and non-loopback services", () => {
  for (const modification of [
    { LUREMS_QA_FOUNDATION_ENABLED: undefined },
    { FUNCTIONS_EMULATOR: undefined },
    { GCLOUD_PROJECT: "psicosaas-3c819", LUREMS_QA_REMOTE_ENABLED: "true" },
    { GOOGLE_CLOUD_PROJECT: "psicosaas-3c819" },
    { FIRESTORE_EMULATOR_HOST: undefined },
    { FIREBASE_AUTH_EMULATOR_HOST: "192.0.2.1:9199" },
  ]) {
    assert.throws(() => authorizeFoundation(request(), { ...env, ...modification }), { code: "failed-precondition" });
  }
});

test("denies an unverified identity, absent allowlist or mismatched QA claim", () => {
  assert.throws(() => authorizeFoundation({ data: { action: "status" } }, env), { code: "unauthenticated" });
  const unverified = request();
  unverified.auth.token.email_verified = false;
  const admin = request("admin");
  admin.auth.token.admin = true;
  for (const candidate of [unverified, admin, request("operator"), request("patient", "qa-stranger"), request("patient", "real-account")]) {
    assert.throws(() => authorizeFoundation(candidate, env), { code: "permission-denied" });
  }
  for (const value of [undefined, "{", '["qa-patient"]', '{"qa-patient":"patient","real-account":"admin"}']) {
    assert.throws(() => authorizeFoundation(request(), { ...env, LUREMS_QA_ALLOWLIST_JSON: value }), { code: "permission-denied" });
  }
});

test("rejects caller-selected paths, identities, roles and text", () => {
  for (const data of [
    { action: "record", database: "(default)" },
    { action: "record", uid: "qa-operator" },
    { action: "record", role: "operator" },
    { action: "record", note: "synthetic text" },
    { action: "delete" },
  ]) {
    assert.throws(() => authorizeFoundation({ ...request(), data }, env), { code: "invalid-argument" });
  }
});
