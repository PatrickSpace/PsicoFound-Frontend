import assert from "node:assert/strict";
import { test } from "node:test";
import { accounts, password, projectId } from "./helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "./helpers/privacy17-fixtures.mjs";
import { adminApps, adminAuth, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall } from "./helpers/patient-http.mjs";

const enabled = process.env.ENABLE_AI_SHARE_28_QA === "true";
const therapyId = "b-active";
const deny = promise => assert.rejects(promise, { code: "permission-denied" });
const who = "B";
const secretTurn = "Conversación sintética privada";
const secretSummary = "Ficha sintética limitada";
const context = (action, revision) => httpCall(who, "manageAiContextConsent28", {
  therapyId, action, revision, confirm: action === "grant",
});
const diary = (action, revision) => httpCall(who, "manageTherapyDiarySharing", {
  therapyId, action, revision, confirmShare: action === "share",
});

async function confirmed() {
  await context("grant", 0);
  const callDraft = (action, extra = {}) => httpCall("B", "manageAiDraft28", { therapyId, action, ...extra });
  const { generation, consentRevision } = await callDraft("resume");
  const { draftId, version } = await callDraft("create", { generation, consentRevision, operationId: "sharing-draft-qa-01" });
  await callDraft("append", { draftId, version, operationId: "sharing-turn-qa-01", text: secretTurn });
  const callSummary = (action, extra) => httpCall("B", "manageAiSummary28", { therapyId, action, draftId, draftVersion: 1, ...extra });
  const preview = await callSummary("prepare");
  const edited = await callSummary("edit", {
    previewId: preview.previewId, revision: preview.revision, operationId: "sharing-edit-qa-01",
    emotion: "Calma", intensity: 7, notes: secretSummary,
  });
  const { summaryId } = await callSummary("confirm", {
    previewId: edited.previewId, revision: edited.revision, operationId: "sharing-confirm-qa-01", confirm: true,
  });
  return summaryId;
}

function api(recordId) {
  const call = (action, data = {}, role = "B") =>
    httpCall(role, "manageAiShare28", { therapyId, recordId, action, ...data });
  const status = () => call("status");
  const update = (view, summary, conversation, operationId, extra = {}) => call("set", {
    authorityVersion: view.authorityVersion, revision: view.revision,
    summary, conversation, confirm: true, operationId, ...extra,
  });
  const read = (resource, role = "A", data = {}) => call("read", { resource, ...data }, role);
  return { call, status, update, read };
}

test("owner shares independently, with explicit opt-in and idempotent concurrency", { skip: !enabled }, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  try {
    const id = await confirmed();
    const { call, status, update, read } = api(id);
    const original = await status();
    assert.deepEqual({ ...original, authorityVersion: undefined }, {
      eligible: false, revision: 0, summary: false, conversation: false, authorityVersion: undefined,
    });
    await deny(update(original, true, false, "awaiting-diary-01"));
    await deny(read("summary"));
    await deny(read("conversation"));
    await diary("share", 0);
    const initial = await status();
    assert.equal(initial.eligible, true);
    assert.equal(initial.summary, false);
    assert.equal(initial.conversation, false);
    await assert.rejects(update(initial, true, false, "no-confirmation-01", { confirm: false }), { code: "invalid-argument" });
    await deny(call("status", {}, "A"));
    await deny(call("set", {
      authorityVersion: initial.authorityVersion, revision: 0, summary: true, conversation: true,
      operationId: "professional-set-01", confirm: true,
    }, "A"));

    const [first, replay] = await Promise.all([
      update(initial, true, false, "only-summary-qa-01"),
      update(initial, true, false, "only-summary-qa-01"),
    ]);
    assert.deepEqual(first, replay);
    assert.equal(first.revision, 1);
    const sheet = await read("summary");
    assert.deepEqual(Object.keys(sheet).sort(), ["confirmedAtMs", "emotion", "intensity", "notes", "resource"]);
    assert.equal(sheet.notes, secretSummary);
    assert.equal(JSON.stringify(sheet).includes(secretTurn), false);
    await deny(read("conversation"));
    await deny(read("summary", "D"));
    await deny(read("summary", "C"));
    await deny(read("summary", "B"));
    await assert.rejects(read("summary", "A", { therapyId: "b-old" }), { code: "permission-denied" });

    const chatOnly = await update(first, false, true, "only-chat-qa-01");
    await deny(read("summary"));
    const transcript = await read("conversation");
    assert.deepEqual(Object.keys(transcript).sort(), ["confirmedAtMs", "resource", "turns"]);
    assert.equal(transcript.turns[0].text, secretTurn);
    assert.equal(JSON.stringify(transcript).includes(secretSummary), false);
    await assert.rejects(update(first, true, true, "stale-permission-01"), { code: "aborted" });

    const competing = await Promise.allSettled([
      update(chatOnly, true, true, "sharing-both-qa-01"),
      update(chatOnly, false, false, "sharing-none-qa-01"),
    ]);
    assert.equal(competing.filter(row => row.status === "fulfilled").length, 1);
    assert.equal(competing.find(row => row.status === "rejected").reason.code, "aborted");
    let both = await status();
    if (!both.summary) both = await update(both, true, true, "sharing-both-qa-02");
    assert.equal((await read("summary")).notes, secretSummary);
    assert.equal((await read("conversation")).turns[0].text, secretTurn);

    await adminAuth.getAuth(app).setCustomUserClaims(accounts.A.uid, { roles: ["admin", "psychologist"] });
    await deny(read("summary", "A"));
    await deny(read("conversation", "A"));
    await adminAuth.getAuth(app).setCustomUserClaims(accounts.A.uid, {});
    const none = await update(both, false, false, "sharing-none-qa-02");
    assert.deepEqual([none.summary, none.conversation], [false, false]);
    await deny(read("summary"));
    await deny(read("conversation"));

    const audit = await db.collection(`therapy_ai_record_shares_qa/${id}/revisions`).get();
    assert.equal(audit.size, none.revision);
    for (const doc of audit.docs) {
      assert.deepEqual(Object.keys(doc.data()).sort(),
        ["actorUid", "conversation", "revision", "summary", "therapistId", "therapyId", "updatedAt"].sort());
    }
    for (const role of ["B", "A", "C"]) {
      if (role === "C") await adminAuth.getAuth(app).setCustomUserClaims(accounts.C.uid, { admin: true });
      const login = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: accounts[role].uid + "@example.test", password, returnSecureToken: true }),
      });
      assert.equal(login.status, 200);
      const { idToken } = await login.json();
      const headers = { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
      for (const suffix of [
        `therapy_ai_summaries_qa/${id}`, `therapy_ai_conversations_qa/${id}`,
        `therapy_ai_record_shares_qa/${id}`, `therapy_ai_record_shares_qa/${id}/revisions/1`,
      ]) {
        const url = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/${suffix}`;
        assert.equal((await fetch(url, { headers })).status, 403);
        assert.equal((await fetch(url, { method: "PATCH", headers, body: "{}" })).status, 403);
      }
    }
    await update(none, true, true, "before-context-revoke-01");
    assert.equal((await read("summary")).notes, secretSummary);
    await context("revoke", 1);
    assert.ok((await httpCall("A", "readPrivacyProtectedTherapyPage", { therapyId, kind: "diary" })).items.length);
    await deny(read("summary"));
    await deny(read("conversation"));
    await context("grant", 2);
    await deny(read("conversation"));
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("diary, context and linkage revocation fence historical reads and stale grants", { skip: !enabled }, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  try {
    const id = await confirmed();
    const { status, update, read } = api(id);
    const original = await status();
    const granted = await update(original, true, true, "initial-share-qa-01");
    assert.equal((await read("summary")).notes, secretSummary);
    const legacyPage = () => httpCall("A", "readPrivacyProtectedTherapyPage", { therapyId, kind: "diary" });
    assert.ok((await legacyPage()).items.length);
    await diary("withdraw", 1);
    await deny(read("summary"));
    await deny(read("conversation"));
    assert.deepEqual((await legacyPage()).items, []);
    const during = await status();
    assert.equal(during.revision, granted.revision);
    assert.equal(during.eligible, false);

    await diary("share", 2);
    const after = await status();
    assert.equal(after.eligible, true);
    assert.deepEqual([after.summary, after.conversation], [false, false]);
    await deny(read("summary"));
    await deny(read("conversation"));
    assert.deepEqual(await update(original, true, true, "initial-share-qa-01"), after);
    await assert.rejects(update(granted, true, true, "delayed-share-qa-01"), { code: "aborted" });
    await update(after, false, true, "reconsent-chat-qa-01");
    await deny(read("summary"));
    assert.equal((await read("conversation")).turns[0].text, secretTurn);
    const source = db.doc("emotional_checkins/prior-b-active");
    await source.update({ note: "Fuente editada después de confirmar" });
    await deny(read("conversation"));
    assert.equal((await status()).eligible, false);

    const therapy = db.doc("terapias/b-active");
    await therapy.update({ terapeutaId: "therapist-d" });
    await deny(read("conversation", "A"));
    await deny(read("conversation", "D"));
    await therapy.update({ terapeutaId: "therapist-a" });
    await deny(read("conversation"));
    await context("revoke", 1);
    await deny(read("summary"));
    await context("grant", 2);
    await deny(read("conversation"));
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("sharing flag off keeps the confirmed record and diary endpoints available", { skip: enabled }, async () => {
  const app = await seedPrivacy17();
  try {
    const id = await confirmed();
    await assert.rejects(api(id).status(), { code: "failed-precondition" });
    await assert.rejects(api(id).read("summary"), { code: "failed-precondition" });
    assert.equal((await httpCall("B", "manageAiSummary28", { therapyId, action: "read", summaryId: id })).notes,
      secretSummary);
    assert.ok((await httpCall("A", "readPrivacyProtectedTherapyPage", { therapyId, kind: "diary" })).items.length);
  } finally {
    await adminApps.deleteApp(app);
  }
});
