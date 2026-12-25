import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { accounts, password, projectId } from "./helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "./helpers/privacy17-fixtures.mjs";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { prepareAiContext28QA, readAiContextForUse28QA } = require("../functions/src/therapy/aiContext28");
const enabled = process.env.ENABLE_AI_CONTEXT_28_QA === "true";
const therapyId = "b-active";
const request = (who) => ({ auth: { uid: accounts[who].uid, token: { email_verified: true } } });
const consent = (who, action, extra = {}) => httpCall(who, "manageAiContextConsent28", { therapyId, action, ...extra });
const orientation = (who, action, extra = {}) => httpCall(who, "manageAiOrientation28", { therapyId, action, ...extra });
const share = (action, revision) => httpCall("B", "manageTherapyDiarySharing",
  { therapyId, action, revision, confirmShare: action === "share" });

test("AI context uses revocable therapy consent and the latest four allowed sources", { skip: !enabled }, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  const prepare = (who = "B", target = therapyId) => prepareAiContext28QA(app, request(who), target);
  const use = (ticket, who = "B") => readAiContextForUse28QA(app, request(who), ticket);
  const requireDenial = promise => assert.rejects(promise, { code: "permission-denied" });
  try {
    assert.deepEqual(await consent("B", "status"), { enabled: false, revision: 0 });
    await requireDenial(prepare());
    await requireDenial(prepare("A"));
    await requireDenial(prepare("C"));
    await requireDenial(prepare("B", "b-other"));
    await requireDenial(consent("A", "grant", { revision: 0, confirm: true }));
    await assert.rejects(consent("B", "grant", { revision: 0 }), { code: "invalid-argument" });
    await requireDenial(orientation("B", "status"));
    await requireDenial(orientation("D", "save", { revision: 0, text: "Ajeno" }));
    await orientation("A", "save", { revision: 0, text: "Orientación expresa QA" });
    const saved = await orientation("A", "status");
    assert.equal(saved.revision, 1);
    assert.equal(saved.text, "Orientación expresa QA");
    assert.ok(Number.isFinite(saved.updatedAtMs));
    await assert.rejects(orientation("A", "save", { revision: 0, text: "Obsoleta" }), { code: "aborted" });
    await requireDenial(prepare());

    const { id } = await httpCall("B", "createEmotionalCheckin", {
      mode: "patient", terapiaId: therapyId, requestId: "ai-context-archive",
      emotions: [{ mood: "Calma", intensity: 6 }], note: "Texto antiguo archivado QA",
    });
    await httpCall("B", "amendManualDiaryEntry", {
      action: "edit", terapiaId: therapyId, entryId: id, expectedVersion: 1,
      emotions: [{ mood: "Calma", intensity: 7 }], note: "Texto vigente hasta archivar QA",
    });
    const identity = { terapiaId: therapyId, pacienteUid: accounts.B.uid, terapeutaId: "therapist-a" };
    await db.doc("therapy_goals/ai-context-active").set({
      ...identity, title: "Objetivo QA", description: "Descripción QA", status: "active", lastNote: "NOTA-META-EXCLUIR",
    });
    await db.doc("therapy_goals/ai-context-achieved").set({
      ...identity, title: "META-CERRADA-EXCLUIR", status: "achieved",
    });
    await db.doc("diary_professional_notes/professional-a/therapies/b-active/entries/manual_qa/versions/1")
      .set({ note: "NOTA-PRIVADA-EXCLUIR" });
    await db.doc("profiles/patient-b").update({ motivoConsulta: "PERFIL-COMPLETO-EXCLUIR" });
    await db.doc("citas/survey-share-b-active").update({
      surveyHistoryConsent: false, notas: "CITA-PRIVADA-EXCLUIR", "surveySummarySnapshot.extra": "CAMPO-EXTRA-EXCLUIR",
    });

    await share("share", 0);
    await requireDenial(prepare());
    await share("withdraw", 1);
    assert.deepEqual(await consent("B", "grant", { revision: 0, confirm: true }),
      { enabled: true, revision: 1 });
    const ticket = await prepare();
    assert.deepEqual(Object.keys(ticket).sort(), ["accessVersion", "revision", "therapyId", "uid"]);
    await requireDenial(use(ticket, "A"));
    await requireDenial(prepare("B", "b-old"));
    const beforeArchive = await use(ticket);
    assert.equal(beforeArchive.diary[0].note, "Texto vigente hasta archivar QA");
    assert.ok(!JSON.stringify(beforeArchive).includes("Texto antiguo archivado"));
    await httpCall("B", "amendManualDiaryEntry", {
      action: "archive", terapiaId: therapyId, entryId: id, expectedVersion: 2,
    });
    const result = await use(ticket);
    assert.deepEqual(result, {
      diary: [{ emotions: [{ mood: "QA-DIARIO-ACTUAL", intensity: 5 }], note: "QA-DIARIO-ACTUAL" }],
      survey: { reason: "Motivo compartido de B", topics: ["Ansiedad"] },
      goals: [{ title: "Objetivo QA", description: "Descripción QA" }],
      orientation: "Orientación expresa QA",
    });
    assert.deepEqual((await httpCall("A", "readPrivacyProtectedTherapyPage",
      { therapyId, kind: "diary" })).items, []);
    assert.deepEqual((await httpCall("A", "readPrivacyProtectedTherapyPage",
      { therapyId, kind: "manual_diary" })).items, []);

    const revoked = await consent("B", "revoke", { revision: 1 });
    assert.deepEqual(revoked, { enabled: false, revision: 2 });
    await requireDenial(use(ticket));
    await requireDenial(prepare());
    await consent("B", "grant", { revision: 2, confirm: true });
    await requireDenial(use(ticket));
    const restored = await prepare();
    await orientation("A", "save", { revision: 1, text: "" });
    assert.equal((await use(restored)).orientation, "");

    for (const who of ["B", "A", "D"]) {
      const login = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: accounts[who].uid + "@example.test", password, returnSecureToken: true }),
      });
      assert.equal(login.status, 200);
      const { idToken } = await login.json();
      const headers = { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
      for (const path of [
        `therapy_ai_context_consents_qa/${therapyId}`,
        `therapy_ai_orientations_qa/${therapyId}/professionals/therapist-a/authors/professional-a`,
      ]) {
        const url = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/${path}`;
        assert.equal((await fetch(url, { headers })).status, 403);
        assert.equal((await fetch(url, { method: "PATCH", headers, body: "{}" })).status, 403);
      }
    }

    const block = db.doc("privacy_17_patients/patient-b/blocked/therapist-a");
    await block.set({ blocked: true });
    await requireDenial(use(restored));
    await requireDenial(orientation("A", "status"));
    await block.set({ blocked: false });
    await requireDenial(prepare());
    await consent("B", "grant", { revision: 3, confirm: true });
    const afterBlock = await prepare();
    await db.doc("terapias/b-active").update({ terapeutaId: "therapist-d" });
    await requireDenial(use(afterBlock));
    await requireDenial(orientation("A", "status"));
    assert.deepEqual(await orientation("D", "status"), { text: "", revision: 0, updatedAtMs: null });
    await db.doc("terapias/b-active").update({ estado: "finalizado" });
    await requireDenial(consent("B", "status"));
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("AI context flag off closes both callable and internal entry points", { skip: enabled }, async () => {
  const app = await seedPrivacy17();
  try {
    await assert.rejects(consent("B", "status"), { code: "failed-precondition" });
    await assert.rejects(orientation("A", "status"), { code: "failed-precondition" });
    await assert.rejects(prepareAiContext28QA(app, request("B"), therapyId), { code: "failed-precondition" });
    const db = adminFirestore.getFirestore(app);
    assert.equal((await db.collection("therapy_ai_context_consents_qa").get()).empty, true);
  } finally {
    await adminApps.deleteApp(app);
  }
});
