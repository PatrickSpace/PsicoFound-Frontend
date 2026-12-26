import assert from "node:assert/strict";
import { test } from "node:test";
import { accounts, password, projectId } from "./helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "./helpers/privacy17-fixtures.mjs";
import { adminApps, adminAuth, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall } from "./helpers/patient-http.mjs";

const enabled = process.env.ENABLE_AI_SUMMARY_28_QA === "true";
const therapyId = "b-active";
const summary = (action, data = {}, who = "B") =>
  httpCall(who, "manageAiSummary28", { therapyId, action, ...data });
const draft = (action, data = {}) => httpCall("B", "manageAiDraft28", { therapyId, action, ...data });
const consent = (action, revision, id = therapyId) => httpCall("B", "manageAiContextConsent28", {
  therapyId: id, action, revision, confirm: action === "grant",
});
const editFields = { emotion: "Calma QA", intensity: 6, notes: "Nota personal de ficha QA" };
const privateTurn = "Texto completo privado QA";
const deny = promise => assert.rejects(promise, { code: "permission-denied" });

async function open(operationId) {
  const { generation, consentRevision } = await draft("resume");
  return draft("create", { generation, consentRevision, operationId });
}
const prepare = opened => summary("prepare", { draftId: opened.draftId, draftVersion: opened.version });
const keys = preview => ({
  draftId: preview.draftId, draftVersion: preview.draftVersion, previewId: preview.previewId, revision: preview.revision,
});
const confirm = (preview, operationId = "confirm-summary-qa-1") =>
  summary("confirm", { ...keys(preview), operationId, confirm: true });

test("final summary callable confirms exactly once and keeps transcript and corrections private", { skip: !enabled }, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  try {
    await deny(summary("prepare", { draftId: "private-draft-id", draftVersion: 0 }));
    await consent("grant", 0);
    const start = await open("summary-draft-qa-1");
    await draft("append", { draftId: start.draftId, version: 0, operationId: "summary-turn-qa-1", text: privateTurn });
    const withTurn = await draft("resume");
    const preview = await prepare(withTurn);
    assert.equal(preview.state, "preview");
    assert.equal(preview.emotion, "QA-DIARIO-ACTUAL");
    const input = keys(preview);
    for (const who of ["A", "C", "D"]) await deny(summary("prepare", {
      draftId: input.draftId, draftVersion: input.draftVersion,
    }, who));
    const admin = adminAuth.getAuth(app);
    await db.doc(`users/${accounts.C.uid}`).update({ roles: ["admin"] });
    await admin.setCustomUserClaims(accounts.C.uid, { roles: ["admin"] });

    const finalRef = db.doc(`therapy_ai_summaries_qa/${start.draftId}`);
    const conversation = db.doc(`therapy_ai_conversations_qa/${start.draftId}`);
    assert.equal((await finalRef.get()).exists, false);
    assert.equal((await conversation.get()).exists, false);
    await assert.rejects(summary("confirm", { ...input, operationId: "invalid-confirm-qa-1", confirm: false }),
      { code: "invalid-argument" });
    await assert.rejects(summary("edit", { ...input, ...editFields, intensity: 11, operationId: "invalid-edit-qa-1" }),
      { code: "invalid-argument" });
    const edit = { ...input, ...editFields, operationId: "first-edit-qa-1" };
    const edited = await summary("edit", edit);
    assert.deepEqual(await summary("edit", edit), edited);
    assert.equal(edited.revision, 1);
    assert.equal(edited.emotion, editFields.emotion);
    await assert.rejects(summary("edit", { ...edit, notes: "Mismo ID con cambios" }), { code: "already-exists" });
    await assert.rejects(confirm(preview), { code: "aborted" });
    const secondEdit = await summary("edit", {
      ...keys(edited), ...editFields, intensity: 7, operationId: "second-edit-qa-1",
    });
    const [a, b] = await Promise.all([confirm(secondEdit), confirm(secondEdit)]);
    assert.deepEqual(a, b);
    assert.equal(a.state, "saved");
    assert.equal(a.summaryId, start.draftId);
    assert.ok(Number.isFinite(a.confirmedAtMs));
    assert.deepEqual(await confirm(secondEdit), a);
    await assert.rejects(confirm(secondEdit, "other-confirm-qa-1"), { code: "aborted" });
    const final = (await finalRef.get()).data();
    const transcript = (await conversation.get()).data();
    assert.equal(final.visibility, "patient");
    assert.equal(transcript.visibility, "patient");
    assert.equal(final.turns, undefined);
    assert.deepEqual(final.corrections.map(row => row.content.intensity), [5, 6]);
    assert.deepEqual(transcript.turns.map(turn => turn.text), [privateTurn]);
    assert.equal(transcript.content, undefined);
    assert.deepEqual(await summary("read", { summaryId: a.summaryId }), {
      ...a, ...editFields, intensity: 7,
    });
    assert.equal((await db.doc("therapy_ai_drafts_qa/b-active").get()).get("turns"), undefined);
    assert.equal((await db.doc("therapy_ai_drafts_qa/b-active").get()).get("summaryPreview"), undefined);
    assert.equal((await draft("resume")).state, "empty");

    for (const who of ["A", "C", "D"]) await deny(summary("read", { summaryId: a.summaryId }, who));
    await consent("grant", 0, "b-old");
    await deny(summary("read", { summaryId: a.summaryId, therapyId: "b-old" }));
    for (const who of ["A", "B", "C"]) {
      const signIn = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: accounts[who].uid + "@example.test", password, returnSecureToken: true }),
      });
      assert.equal(signIn.status, 200);
      const { idToken } = await signIn.json();
      const headers = { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
      for (const path of [finalRef.path, conversation.path]) {
        const url = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/${path}`;
        assert.equal((await fetch(url, { headers })).status, 403);
        assert.equal((await fetch(url, { method: "PATCH", headers, body: "{}" })).status, 403);
      }
    }
    assert.deepEqual((await httpCall("A", "readPrivacyProtectedTherapyPage", { therapyId, kind: "diary" })).items, []);
    await consent("revoke", 1);
    await deny(summary("read", { summaryId: a.summaryId }));
    await consent("grant", 2);
    await deny(summary("read", { summaryId: a.summaryId }));
    assert.deepEqual((await db.collection("therapy_ai_summaries_qa").get()).docs.map(doc => doc.id), [a.summaryId]);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("summary preview cannot outlive its context, draft, consent, expiry or assignment", { skip: !enabled }, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  try {
    await consent("grant", 0);
    const opened = await open("summary-draft-qa-2");
    const preview = await prepare(opened);
    const source = db.doc("emotional_checkins/prior-b-active");
    await source.update({ mood: "Emoción cambiada QA" });
    await assert.rejects(confirm(preview), { code: "aborted" });
    const refreshed = await prepare(opened);
    assert.notEqual(refreshed.previewId, preview.previewId);
    const discard = keys(refreshed);
    assert.deepEqual(await summary("discard", discard), { state: "discarded" });
    assert.deepEqual(await summary("discard", discard), { state: "discarded" });
    await assert.rejects(confirm(refreshed), { code: "aborted" });
    assert.equal((await draft("resume")).state, "active");

    const beforeChange = await prepare(opened);
    await draft("append", { draftId: opened.draftId, version: 0, operationId: "summary-turn-qa-2", text: "Cambio de conversación" });
    await assert.rejects(confirm(beforeChange), { code: "aborted" });
    const beforeRevoke = await prepare(await draft("resume"));
    await consent("revoke", 1);
    await deny(confirm(beforeRevoke));
    await consent("grant", 2);
    await assert.rejects(confirm(beforeRevoke), { code: "aborted" });
    assert.equal((await draft("resume")).state, "empty");

    const timeout = await open("summary-draft-expiry");
    const beforeTimeout = await prepare(timeout);
    await db.doc("therapy_ai_drafts_qa/b-active").update({ expiresAt: adminFirestore.Timestamp.fromMillis(Date.now() - 1_000) });
    await assert.rejects(confirm(beforeTimeout), { code: "aborted" });
    assert.equal((await draft("resume")).state, "empty");
    const reassigned = await prepare(await open("summary-draft-transfer"));
    const therapy = db.doc("terapias/b-active");
    await therapy.update({ terapeutaId: "therapist-d" });
    await deny(confirm(reassigned));
    await therapy.update({ terapeutaId: "therapist-a" });
    await assert.rejects(confirm(reassigned), { code: "aborted" });
    assert.equal((await draft("resume")).state, "empty");

    const discardedDraft = await open("summary-draft-discarded");
    const stale = await prepare(discardedDraft);
    await draft("discard", { draftId: discardedDraft.draftId, version: discardedDraft.version });
    await assert.rejects(confirm(stale), { code: "aborted" });
    assert.equal((await db.collection("therapy_ai_summaries_qa").get()).empty, true);
    assert.equal((await db.collection("therapy_ai_conversations_qa").get()).empty, true);
    const finishNow = await prepare(await open("summary-draft-finish-now"));
    const contenders = await Promise.allSettled([
      summary("edit", { ...keys(finishNow), ...editFields, operationId: "racing-edit-qa-1" }),
      confirm(finishNow),
    ]);
    const winners = contenders.filter(value => value.status === "fulfilled");
    assert.equal(winners.length, 1);
    assert.equal(contenders.find(value => value.status === "rejected").reason.code, "aborted");
    const winner = winners[0].value;
    const finished = winner.state === "preview" ? await confirm(winner) : winner;
    assert.equal(finished.state, "saved");
    const final = await summary("read", { summaryId: finished.summaryId });
    assert.equal(final.emotion, winner.state === "preview" ? editFields.emotion : finishNow.emotion);
    const conversation = await db.doc(`therapy_ai_conversations_qa/${finished.summaryId}`).get();
    assert.deepEqual(conversation.get("turns"), []);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("summary flag off preserves the private draft and diary callable", { skip: enabled }, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  try {
    await consent("grant", 0);
    const opened = await open("summary-disabled-draft");
    await assert.rejects(prepare(opened), { code: "failed-precondition" });
    assert.equal((await draft("resume")).state, "active");
    assert.deepEqual((await httpCall("A", "readPrivacyProtectedTherapyPage", { therapyId, kind: "diary" })).items, []);
  } finally {
    await adminApps.deleteApp(app);
  }
});
