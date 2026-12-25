const assert = require("node:assert/strict");
const {test} = require("node:test");
const {localInbox30Enabled} = require("./inbox30");

test("notification center requires all QA controls and loopback", () => {
  const local = {
    ENABLE_NOTIFICATION_CENTER_30_QA: "true",
    FUNCTIONS_EMULATOR: "true",
    GCLOUD_PROJECT: "demo-lurems-followup",
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
  };
  assert.equal(localInbox30Enabled(local), true);
  for (const key of Object.keys(local)) {
    assert.equal(localInbox30Enabled({...local, [key]: undefined}), false);
  }
  assert.equal(localInbox30Enabled({
    ...local, GCLOUD_PROJECT: "psicosaas-3c819",
  }), false);
  assert.equal(localInbox30Enabled({
    ...local, FIRESTORE_EMULATOR_HOST: "10.0.0.4:8080",
  }), false);
});
