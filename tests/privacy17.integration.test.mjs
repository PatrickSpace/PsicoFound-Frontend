import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { initializeApp, deleteApp } from "firebase/app";
import { collection, connectFirestoreEmulator, doc, getDocFromServer, getDocsFromServer, getFirestore, query, setDoc, terminate, where } from "firebase/firestore";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";
import { accounts, password, projectId } from "./helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "./helpers/privacy17-fixtures.mjs";

const require = createRequire(import.meta.url);
const { localPrivacyEnabled } = require("../functions/src/accounts/privacy17Gate");
const authHost = "127.0.0.1:9099";
const functionsHost = "127.0.0.1:5001";

test("the QA callable gate is closed unless every isolation requirement is met", () => {
  const safe = {
    ENABLE_PRIVACY_17_QA: "true", FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT: projectId,
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080", FIREBASE_AUTH_EMULATOR_HOST: authHost,
  };
  assert.equal(localPrivacyEnabled(safe), true);
  for (const key of Object.keys(safe)) assert.equal(localPrivacyEnabled({ ...safe, [key]: undefined }), false, key);
  assert.equal(localPrivacyEnabled({ ...safe, GCLOUD_PROJECT: "psicosaas-3c819" }), false);
  assert.equal(localPrivacyEnabled({ ...safe, FIRESTORE_EMULATOR_HOST: "example.test:8080" }), false);
});

test("real callable and Firestore rules revoke prior and future diary visibility per therapy", async () => {
  const adminApp = await seedPrivacy17({ currentShared: false });
  const admin = adminFirestore.getFirestore(adminApp);
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, authHost);
  const clients = {};
  try {
    for (const [who, {uid}] of Object.entries(accounts)) {
      const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic-only`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: `${uid}@example.test`, password, returnSecureToken: true }),
      });
      assert.equal(response.ok, true);
      const { idToken } = await response.json();
      const app = initializeApp({ projectId, apiKey: "synthetic-only" }, `privacy17-${who}`);
      const db = getFirestore(app);
      connectFirestoreEmulator(db, "127.0.0.1", 8080, { mockUserToken: { sub: uid, user_id: uid } });
      clients[who] = { app, db, idToken };
    }

    async function call(who, name, data) {
      const headers = { "content-type": "application/json" };
      if (who) headers.authorization = `Bearer ${clients[who].idToken}`;
      const response = await fetch(`http://${functionsHost}/${projectId}/southamerica-east1/${name}`, {
        method: "POST", headers, body: JSON.stringify({ data }),
      });
      return response.json();
    }

    const link = (who) => call(who, "getPrivacy17ContinuityLink", { therapyId: "b-active" });
    assert.deepEqual((await link("B")).result, { previousTherapyId: "" });
    const pointer = admin.doc("privacy_17_continuity/b-active");
    await pointer.set({ patientUid: accounts.B.uid, reason: "professional_exit", previousTherapyId: "b-other" });
    assert.deepEqual((await link("B")).result, { previousTherapyId: "b-other" });
    for (const who of ["A", "D", "X"]) assert.equal((await link(who)).error.status, "PERMISSION_DENIED");
    await assert.rejects(getDocFromServer(doc(clients.B.db, pointer.path)), { code: "permission-denied" });
    await pointer.update({ previousTherapyId: "c-old" });
    assert.deepEqual((await link("B")).result, { previousTherapyId: "" });

    await admin.doc(`privacy_17_patients/${accounts.B.uid}/affected/b-other`).set({
      status: "eligible_for_matching",
    });
    await admin.doc("emotional_checkins/continuity-prior").set({
      terapiaId: "b-other", pacienteUid: accounts.B.uid, terapeutaId: "therapist-d",
      mood: "QA-CONTINUIDAD", note: "SINTÉTICA", hiddenClinicalNote: "NO-MOSTRAR",
    });
    const continuity = (who, action, rest = {}) => call(who, "managePrivacy17Continuity", {
      action, therapyId: "b-active", ...rest,
    });
    assert.equal((await continuity("B", "status")).result.options[0].id, "b-other");
    assert.deepEqual((await continuity("A", "read")).result.sections, {});
    assert.equal((await continuity("D", "read")).error.status, "PERMISSION_DENIED");
    const grant = { previousTherapyId: "b-other", sections: ["diary"], revision: 0, confirm: true };
    assert.equal((await continuity("A", "save", grant)).error.status, "PERMISSION_DENIED");
    assert.equal((await continuity("B", "save", { ...grant, confirm: false })).error.status, "INVALID_ARGUMENT");
    assert.equal((await continuity("B", "save", grant)).result.revision, 1);
    const selected = (await continuity("A", "read")).result.sections;
    assert.deepEqual(Object.keys(selected), ["diary"]);
    assert.deepEqual(selected.diary[0], { id: "continuity-prior", mood: "QA-CONTINUIDAD", note: "SINTÉTICA" });
    assert.equal((await continuity("B", "save", { ...grant, sections: [] })).error.status, "ABORTED");
    assert.equal((await continuity("B", "save", { ...grant, sections: [], revision: 1 })).result.revision, 2);
    assert.deepEqual((await continuity("A", "read")).result.sections, {});

    const pref = (who, action, options = {}) => call(who, "manageTherapyDiarySharing", { action, therapyId: "b-active", ...options });
    const page = (who, kind, therapyId = "b-active") => call(who, "readPrivacyProtectedTherapyPage", { therapyId, kind });
    const read = (who, path) => getDocFromServer(doc(clients[who].db, path));
    const deny = { code: "permission-denied" };
    const diary = "emotional_checkins/prior-b-active";
    const diaryEvent = "longitudinal_history/emotion_prior-b-active";
    assert.equal((await pref(null, "status")).error.status, "UNAUTHENTICATED");
    assert.equal((await pref("A", "status")).error.status, "PERMISSION_DENIED");
    assert.equal((await pref("X", "withdraw", { revision: 0 })).error.status, "PERMISSION_DENIED");
    assert.equal((await page("D", "history")).error.status, "PERMISSION_DENIED");
    assert.deepEqual((await pref("B", "status")).result, { shared: false, revision: 0 });
    assert.equal((await page("A", "diary")).result.items.length, 0);
    assert.deepEqual((await pref("B", "share", { revision: 0, confirmShare: true })).result, { shared: true, revision: 1 });
    assert.equal((await page("A", "diary")).result.items[0].note, "QA-DIARIO-ACTUAL");
    await assert.rejects(read("A", diary), deny);
    await assert.rejects(setDoc(doc(clients.B.db, "therapy_diary_consents/b-active"), { shared: false }), deny);

    const writes = await Promise.all([pref("B", "withdraw", { revision: 1 }), pref("B", "withdraw", { revision: 1 })]);
    assert.equal(writes.filter((result) => result.result?.shared === false).length, 1);
    assert.equal(writes.filter((result) => result.error?.status === "ABORTED").length, 1);
    assert.deepEqual((await pref("B", "status")).result, { shared: false, revision: 2 });
    assert.equal((await page("A", "diary")).result.items.length, 0);
    assert.deepEqual((await page("A", "history")).result.items.map((item) => item.id), ["event-b-active"]);
    assert.equal((await page("A", "diary", "b-old")).result.items[0].note, "QA-DIARIO-OTRA");
    for (const path of [diary, diaryEvent]) {
      await assert.rejects(read("A", path), deny);
      await assert.rejects(read("X", path), deny);
      assert.equal((await read("B", path)).exists(), true);
    }
    const therapistQuery = query(collection(clients.A.db, "emotional_checkins"), where("terapeutaId", "==", "therapist-a"));
    await assert.rejects(getDocsFromServer(therapistQuery), deny);
    const patientHistoryQuery = query(collection(clients.B.db, "longitudinal_history"),
      where("terapiaId", "==", "b-active"), where("pacienteUid", "==", accounts.B.uid));
    assert.equal((await getDocsFromServer(patientHistoryQuery)).size, 2);
    assert.equal((await read("A", "citas/session-b-active")).data().sessionSummary, "Resumen compartido b-active");
    const fresh = await call("B", "createEmotionalCheckin", {
      mode: "patient", terapiaId: "b-active", requestId: "privacy-new", mood: "QA-POST-RETIRO",
      intensity: 5, energy: 6, sleepQuality: 7, note: "SINTÉTICO", tags: [],
    });
    assert.ok(fresh.result?.id);
    await assert.rejects(read("A", `emotional_checkins/${fresh.result.id}`), deny);
    assert.equal((await read("B", `emotional_checkins/${fresh.result.id}`)).exists(), true);
    assert.equal((await pref("B", "share", { revision: 2 })).error.status, "INVALID_ARGUMENT");
    assert.equal((await pref("B", "share", { revision: 0, confirmShare: true })).error.status, "ABORTED");
    assert.deepEqual((await pref("B", "share", { revision: 2, confirmShare: true })).result, { shared: true, revision: 3 });
    assert.equal((await page("A", "diary")).result.items.length, 2);
    assert.equal((await admin.collection("therapy_diary_consents/b-active/revisions").get()).size, 3);
    assert.equal((await admin.doc("terapias/b-active").get()).data().estado, "activo");

    await admin.doc("runtime_controls/privacy_17").set({ enabled: false });
    assert.equal((await pref("B", "status")).error.status, "FAILED_PRECONDITION");
    assert.equal((await getDocsFromServer(therapistQuery)).size, 3);
    const legacyTherapistHistory = query(collection(clients.A.db, "longitudinal_history"), where("terapiaId", "==", "b-active"));
    assert.equal((await getDocsFromServer(legacyTherapistHistory)).size, 3);
  } finally {
    for (const { app, db } of Object.values(clients)) {
      await terminate(db);
      await deleteApp(app);
    }
    await adminApps.deleteApp(adminApp);
  }
});
