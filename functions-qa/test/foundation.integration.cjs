const { test } = require("node:test");
const assert = require("node:assert/strict");
const { initializeApp, deleteApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");
const { DEMO_PROJECT, DATABASE } = require("../guard");

const password = "Synthetic-fixture-qa-2026";
const endpoint = `http://127.0.0.1:5109/${DEMO_PROJECT}/southamerica-east1/qaFoundationTest`;
const identityUrl = "http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic";

async function provision(auth, uid, role, verified = true) {
  const email = `${uid}@example.test`;
  await auth.createUser({ uid, email, emailVerified: verified, password });
  if (role) await auth.setCustomUserClaims(uid, { luremsQaRole: role });
  const response = await fetch(identityUrl, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).idToken;
}

async function call(action, token, extra) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(endpoint, {
    method: "POST", headers, body: JSON.stringify({ data: { action, ...extra } }),
  });
  return response.json();
}

test("callable scope, deny rules and exactly one synthetic receipt", async () => {
  assert.equal(process.env.GCLOUD_PROJECT, DEMO_PROJECT);
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1:8189");
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9199");

  const app = initializeApp({ projectId: DEMO_PROJECT }, "integration");
  try {
    const auth = getAuth(app);
    const patient = await provision(auth, "qa-patient", "patient");
    const qa = getFirestore(app, DATABASE);
    if (process.env.LUREMS_QA_FOUNDATION_ENABLED !== "true") {
      assert.equal((await call("record", patient)).error.status, "FAILED_PRECONDITION");
      assert.ok((await qa.collection("qa_foundation_receipts").get()).empty);
      return;
    }

    const psychologist = await provision(auth, "qa-psychologist", "psychologist");
    const operator = await provision(auth, "qa-operator", "operator");
    const stranger = await provision(auth, "qa-stranger", "patient");
    const badRole = await provision(auth, "qa-mismatch", "operator");
    const unverified = await provision(auth, "qa-unverified", "patient", false);
    const noClaim = await provision(auth, "qa-no-claim");
    assert.equal((await call("status")).error.status, "UNAUTHENTICATED");
    for (const token of [stranger, badRole, unverified, noClaim]) {
      assert.equal((await call("record", token)).error.status, "PERMISSION_DENIED");
    }
    assert.equal((await call("record", patient, { uid: "qa-operator" })).error.status, "INVALID_ARGUMENT");
    assert.deepEqual((await call("status", patient)).result, { role: "patient", recorded: false });
    for (const response of await Promise.all(Array.from({ length: 4 }, () => call("record", patient)))) {
      assert.deepEqual(response.result, { role: "patient", recorded: true });
    }
    const receipt = qa.doc("qa_foundation_receipts/qa-patient");
    const first = (await receipt.get()).data();
    assert.deepEqual(Object.keys(first).sort(), ["recordedAt", "schemaVersion"]);
    assert.equal(first.schemaVersion, 1);
    assert.deepEqual((await call("record", patient)).result, { role: "patient", recorded: true });
    assert.ok((await receipt.get()).get("recordedAt").isEqual(first.recordedAt));
    assert.deepEqual((await call("status", psychologist)).result, { role: "psychologist", recorded: false });
    assert.deepEqual((await call("status", operator)).result, { role: "operator", recorded: false });
    assert.equal((await qa.collection("qa_foundation_receipts").get()).size, 1);
    assert.ok((await getFirestore(app).collection("qa_foundation_receipts").get()).empty);

    const path = `http://127.0.0.1:8189/v1/projects/${DEMO_PROJECT}/databases/${DATABASE}/documents/${receipt.path}`;
    const headers = { Authorization: `Bearer ${patient}`, "Content-Type": "application/json" };
    assert.equal((await fetch(path, { headers })).status, 403);
    assert.equal((await fetch(path, { headers, method: "PATCH", body: '{"fields":{}}' })).status, 403);
  } finally {
    await deleteApp(app);
  }
});
