import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { adminAuth, adminFirestore } from "./helpers/admin-sdk.mjs";
import { deliver } from "./helpers/didit36-fixtures.mjs";
import { password } from "./helpers/followup-fixtures.mjs";
import { httpCall, seedPatient, seedSlots, reserve } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { agendaDate } = require("../functions/src/appointments/schedulePolicy.mjs");
const enabled = process.env.ENABLE_PATIENT_IDENTITY_36_QA === "true";
const endpoint = "managePatientIdentity36";
const consentVersion = "didit-pe-dni-qa-v1";
const start = (who, more) => httpCall(who, endpoint, { action: "start",
  biometricConsent: true, consentVersion, ...more });

test("identity mock, survey and booking through real emulator callables", async () => {
  const app = await seedPatient();
  const db = adminFirestore.getFirestore(app);
  const owner = db.doc("users/patient-b");
  await owner.update({ identity36NewPatient: true });
  await seedSlots(db);
  const initialAppointments = (await db.collection("citas").get()).size;
  const conversation = db.doc("conversations/patient-b");
  const initialConversation = (await conversation.get()).updateTime;
  const survey = (uid) => httpCall(uid, "startProfileChatConversation", {});
  if (!enabled) {
    assert.equal(await deliver({ timestamp: Math.floor(Date.now() / 1000) }, {
      signature: "0".repeat(64),
    }), 404);
    await assert.rejects(start("B"), { code: "failed-precondition" });
    assert.ok((await survey("B")).sessionId);
    assert.equal((await db.collection("patient_identity_36_qa").get()).size, 0);
    return;
  }

  assert.ok((await survey("C")).sessionId);
  for (const name of ["startProfileChatConversation", "sendProfileChatMessage",
    "resetProfileChatConversation", "confirmProfileSummary", "updateProfilePreferences"]) {
    await assert.rejects(httpCall("B", name, {}), {
      code: "failed-precondition", details: { reason: "patient_identity_required" },
    });
  }
  await assert.rejects(reserve(), { code: "failed-precondition",
    details: { reason: "patient_identity_required" } });
  assert.deepEqual((await conversation.get()).updateTime, initialConversation);
  assert.equal((await db.collection("citas").get()).size, initialAppointments);
  await assert.rejects(start("review-admin"), { code: "permission-denied" });
  await assert.rejects(start("B", { biometricConsent: false }), { code: "invalid-argument" });
  await assert.rejects(start("B", { photo: "synthetic-upload" }), { code: "invalid-argument" });
  const [pending, repeated] = await Promise.all([start("B"), start("B")]);
  assert.deepEqual(pending, repeated);
  assert.equal(pending.status, "pending");
  await assert.rejects(httpCall("C", endpoint, { action: "verify", reference: pending.reference }),
    { code: "failed-precondition" });

  const today = agendaDate(new Date());
  const year = Number(today.slice(0, 4));
  const age18 = (year - 18) + today.slice(4);
  const mock = { synthetic: true, documentType: "PE_DNI", authentic: true,
    birthDate: age18, liveness: true, faceMatch: true, registry: "match" };
  const verify = (who, reference) => httpCall(who, endpoint, { action: "verify", reference });
  await assert.rejects(verify("B", pending.reference), { code: "failed-precondition" });
  await db.doc("patient_identity_36_fixtures_qa/patient-b").set(mock);
  const results = await Promise.all([verify("B", pending.reference), verify("B", pending.reference)]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[0].status, "verified");
  assert.deepEqual(Object.keys((await db.doc("patient_identity_36_qa/patient-b").get()).data()).sort(),
    ["consentVersion", "consentedAtMs", "decidedAtMs", "method", "reference", "status"]);
  assert.ok((await survey("B")).sessionId);
  assert.ok(await reserve());

  const template = (await owner.get()).data();
  for (const [name, patch, expected] of [
    ["underage", { birthDate: (year - 17) + today.slice(4) }, "rejected"],
    ["discrepancy", { registry: "discrepancy" }, "review"],
    ["liveness", { liveness: false }, "rejected"],
    ["match", { faceMatch: false }, "rejected"],
    ["passport", { documentType: "passport", registry: "discrepancy" }, "rejected"],
  ]) {
    const uid = "qa-identity-" + name;
    await adminAuth.getAuth(app).createUser({ uid, email: uid + "@example.test", emailVerified: true, password });
    await db.doc("users/" + uid).set({ ...template, id: uid, email: uid + "@example.test" });
    const started = await start(uid);
    await db.doc("patient_identity_36_fixtures_qa/" + uid).set({ ...mock, ...patch });
    assert.equal((await verify(uid, started.reference)).status, expected);
    await assert.rejects(survey(uid), { code: "failed-precondition",
      details: { reason: "patient_identity_required" } });
  }

  const login = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic",
    { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "patient-b@example.test", password, returnSecureToken: true }) });
  assert.equal(login.status, 200);
  const { idToken } = await login.json();
  const url = "http://127.0.0.1:8189/v1/projects/demo-lurems-followup/databases/(default)/documents/patient_identity_36_qa/patient-b";
  assert.equal((await fetch(url, { headers: { Authorization: "Bearer " + idToken } })).status, 403);
});
