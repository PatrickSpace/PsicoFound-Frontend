import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { accounts, password } from "./helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "./helpers/privacy17-fixtures.mjs";
import { adminApps, adminAuth, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { prepareAiConsumption28QA, consumeAiContext28QA } =
  require("../functions/src/therapy/aiConsumer28");
const enabled = process.env.ENABLE_AI_CONSUMER_28_QA === "true";
const therapyId = "b-active";
const deny = promise => assert.rejects(promise, { code: "permission-denied" });
const consent = (action, revision) => httpCall("B", "manageAiContextConsent28",
  { therapyId, action, revision, confirm: action === "grant" });

async function authenticated(app, who) {
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  const login = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: accounts[who].uid + "@example.test", password, returnSecureToken: true }),
  });
  assert.equal(login.status, 200);
  const token = await adminAuth.getAuth(app).verifyIdToken((await login.json()).idToken);
  return { auth: { uid: token.uid, token } };
}

async function delayed(app, claim, handle) {
  let entered, release;
  const inFlight = new Promise(resolve => { entered = resolve; });
  const paused = new Promise(resolve => { release = resolve; });
  const result = consumeAiContext28QA(app, claim, handle, {
    waitForResponse: () => {
      entered();
      return paused;
    },
  });
  await Promise.race([inFlight, result.then(() => { throw new Error("Missing deferred operation."); })]);
  return { result, release };
}

test("synthetic consumer authorizes dispatch once and rejects changes before it", { skip: !enabled }, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  const patient = await authenticated(app, "B");
  const professional = await authenticated(app, "A");
  const other = await authenticated(app, "C");
  const prepare = target => prepareAiConsumption28QA(app, patient, target ?? therapyId);
  let reached = 0;
  const consume = handle => consumeAiContext28QA(app, patient, handle, {
    waitForResponse: () => { reached++; },
  });
  try {
    await assert.rejects(prepareAiConsumption28QA(app, {}, therapyId), { code: "unauthenticated" });
    await deny(prepare());
    await deny(prepareAiConsumption28QA(app, professional, therapyId));
    await deny(prepareAiConsumption28QA(app, other, therapyId));

    await consent("grant", 0);
    await deny(prepare("b-old"));
    const revoked = await prepare();
    await consent("revoke", 1);
    await deny(consume(revoked));
    await consent("grant", 2);
    await deny(consume(revoked));

    const therapy = db.doc("terapias/b-active");
    const reassigned = await prepare();
    await therapy.update({ terapeutaId: "therapist-d" });
    await deny(consume(reassigned));
    await therapy.update({ terapeutaId: "therapist-a" });
    await deny(consume(reassigned));

    const paused = await prepare();
    await therapy.update({ estado: "pausa" });
    await therapy.update({ estado: "activo" });
    await deny(consume(paused));
    const suspended = await prepare();
    const user = db.doc("users/patient-b");
    await user.update({ accountStatus: "suspended", accountStatusUpdatedAt: adminFirestore.FieldValue.serverTimestamp() });
    await user.update({ accountStatus: "active", accountStatusUpdatedAt: adminFirestore.FieldValue.serverTimestamp() });
    await deny(consume(suspended));
    assert.equal(reached, 0);

    const handle = await prepare();
    assert.deepEqual(Object.keys(handle), []);
    assert.ok(Object.isFrozen(handle));
    await deny(consume({}));
    await deny(consumeAiContext28QA(app, professional, handle));
    const results = await Promise.allSettled([consume(handle), consume(handle)]);
    assert.equal(results.filter(item => item.status === "fulfilled").length, 1);
    assert.deepEqual(results.find(item => item.status === "fulfilled").value,
      { status: "accepted", answer: "Respuesta ficticia con contexto autorizado." });
    assert.equal(results.find(item => item.status === "rejected").reason.code, "permission-denied");
    assert.equal(reached, 1);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("deferred result is discarded after revocation, state and source changes", { skip: !enabled }, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  const patient = await authenticated(app, "B");
  const prepare = () => prepareAiConsumption28QA(app, patient, therapyId);
  const therapy = db.doc("terapias/b-active");
  const auth = adminAuth.getAuth(app);
  const discardAfter = async action => {
    const handle = await prepare();
    const operation = await delayed(app, patient, handle);
    try {
      await deny(consumeAiContext28QA(app, patient, handle));
      await action();
    } finally {
      operation.release();
    }
    assert.deepEqual(await operation.result, { status: "discarded" });
    await deny(consumeAiContext28QA(app, patient, handle));
  };
  try {
    await consent("grant", 0);
    const saveOrientation = (revision, text) => httpCall("A", "manageAiOrientation28",
      { therapyId, action: "save", revision, text });
    await saveOrientation(0, "Orientación inicial QA");
    const originalCollections = (await db.listCollections()).map(ref => ref.id).sort();
    await discardAfter(async () => {
      await consent("revoke", 1);
      await consent("grant", 2);
    });
    await discardAfter(async () => {
      await therapy.update({ terapeutaId: "therapist-d" });
      await therapy.update({ terapeutaId: "therapist-a" });
    });
    await discardAfter(async () => {
      await therapy.update({ estado: "finalizado" });
    });
    await deny(prepare());
    await therapy.update({ estado: "activo" });
    await discardAfter(() => auth.updateUser(accounts.B.uid, { disabled: true }));
    await auth.updateUser(accounts.B.uid, { disabled: false });
    await discardAfter(async () => {
      await saveOrientation(1, "Cambio QA");
      await saveOrientation(2, "Orientación inicial QA");
    });

    const { id } = await httpCall("B", "createEmotionalCheckin", {
      mode: "patient", terapiaId: therapyId, requestId: "consumer-archive",
      emotions: [{ mood: "Calma", intensity: 5 }], note: "Contenido sintético excluido del resultado",
    });
    await discardAfter(() => httpCall("B", "amendManualDiaryEntry", {
      action: "archive", terapiaId: therapyId, entryId: id, expectedVersion: 1,
    }));
    const rootsAfter = (await db.listCollections()).map(ref => ref.id).sort();
    assert.deepEqual(rootsAfter.filter(name => !originalCollections.includes(name)), ["therapy_diary_entries"]);
    const allowed = await consumeAiContext28QA(app, patient, await prepare());
    assert.deepEqual(allowed, { status: "accepted", answer: "Respuesta ficticia con contexto autorizado." });
    assert.deepEqual((await db.listCollections()).map(ref => ref.id).sort(), rootsAfter);
    const failedWait = await consumeAiContext28QA(app, patient, await prepare(), {
      waitForResponse: () => Promise.reject(new Error("Fallo de prueba privado")),
    });
    assert.deepEqual(failedWait, { status: "discarded" });
    assert.deepEqual((await db.listCollections()).map(ref => ref.id).sort(), rootsAfter);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("consumer flag off preserves the consent, diary and authorization endpoints", { skip: enabled }, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  try {
    const patient = await authenticated(app, "B");
    assert.deepEqual(await consent("grant", 0), { enabled: true, revision: 1 });
    await assert.rejects(prepareAiConsumption28QA(app, patient, therapyId), { code: "failed-precondition" });
    await assert.rejects(consumeAiContext28QA(app, patient, {}), { code: "failed-precondition" });
    assert.deepEqual((await httpCall("A", "readPrivacyProtectedTherapyPage", { therapyId, kind: "diary" })).items, []);
    assert.deepEqual(await consent("revoke", 1), { enabled: false, revision: 2 });
  } finally {
    await adminApps.deleteApp(app);
  }
});
