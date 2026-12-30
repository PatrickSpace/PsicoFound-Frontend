import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { accounts, password, projectId } from "./helpers/followup-fixtures.mjs";
import { seedPrivacy17 } from "./helpers/privacy17-fixtures.mjs";
import { adminApps, adminAuth, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { manageAiDraft28 } = require("../functions/src/therapy/aiDraft28");
const { runAiDraftCleanup28QA } = require("../functions/src/therapy/aiDraftCleanup28");
const { applySessionBudget } = require("../functions/src/lumis/sessionBudget");
const { recoverDueLumisUsage } = require("../functions/src/lumis/usageLedger");
const metered = process.env.ENABLE_AI_DRAFT_LUMIS_28_QA === "true";
const crisisEnabled = process.env.ENABLE_AI_DRAFT_CRISIS_28_QA === "true";
const crisisText = "Pienso quitarme la vida";
const cleanupEnabled = process.env.ENABLE_AI_DRAFT_CLEANUP_28_QA === "true";
const exec = promisify(execFile);
const runCli = (enabled) => exec(process.execPath, ["functions/scripts/ai-draft-28-cleanup.js", "--once"], {
  env: { ...process.env, ENABLE_AI_DRAFT_CLEANUP_28_QA: String(enabled) },
});
const enabled = process.env.ENABLE_AI_DRAFT_28_QA === "true";
const therapyId = "b-active";
const draft = (action, data = {}, who = "B") =>
  httpCall(who, "manageAiDraft28", { therapyId, action, ...data });
const consent = (action, revision, therapyId = "b-active") =>
  httpCall("B", "manageAiContextConsent28", { therapyId, action, revision, confirm: action === "grant" });
const deny = promise => assert.rejects(promise, { code: "permission-denied" });
const marker = "Texto personal de prueba PARA NO COMPARTIR";
const content = (draftId, version = 0, operationId = "ask-private-qa-1", text = marker) =>
  ({ draftId, version, operationId, text });

async function credentials(app, who) {
  assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, "127.0.0.1:9099");
  const login = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: accounts[who].uid + "@example.test", password, returnSecureToken: true }),
  });
  assert.equal(login.status, 200);
  const { idToken } = await login.json();
  const token = await adminAuth.getAuth(app).verifyIdToken(idToken);
  return { auth: { uid: token.uid, token }, idToken };
}

async function open(operationId, overrides = {}) {
  const { generation, consentRevision } = await draft("resume", overrides);
  return draft("create", { generation, consentRevision, operationId, ...overrides });
}

test("draft callable isolates ownership, persists one turn per version and archives only metadata", { skip: !enabled || metered }, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  const ref = db.doc("therapy_ai_drafts_qa/b-active");
  try {
    await deny(draft("resume"));
    await consent("grant", 0);
    await deny(draft("resume", {}, "A"));
    await deny(draft("resume", {}, "C"));
    await deny(draft("resume", { therapyId: "b-old" }));
    await deny(draft("resume", { therapyId: "b-other" }));
    await db.doc(`users/${accounts.C.uid}`).update({ roles: ["admin"] });
    await adminAuth.getAuth(app).setCustomUserClaims(accounts.C.uid, { roles: ["admin"] });
    await deny(draft("resume", {}, "C"));

    const start = await draft("resume");
    assert.deepEqual(start, { state: "empty", generation: 0, consentRevision: 1 });
    const create = { generation: 0, consentRevision: 1, operationId: "start-draft-qa-1" };
    const [created, replay] = await Promise.all([draft("create", create), draft("create", create)]);
    assert.deepEqual(created, replay);
    assert.deepEqual(created.turns, []);
    assert.equal(created.version, 0);
    const stored = (await ref.get()).data();
    assert.equal(stored.expiresAt.toMillis() - stored.createdAt.toMillis(), 24 * 60 * 60 * 1000);
    await assert.rejects(draft("append", content(created.draftId, 0, "too-long-qa-1", "x".repeat(1201))),
      { code: "invalid-argument" });
    await assert.rejects(draft("append", { ...content(created.draftId), answer: "injected" }),
      { code: "invalid-argument" });

    const input = content(created.draftId);
    const [first, repeated] = await Promise.all([draft("append", input), draft("append", input)]);
    assert.deepEqual(first, { state: "saved", draftId: created.draftId, version: 1 });
    assert.deepEqual(repeated, first);
    assert.deepEqual(await draft("append", input), first);
    await assert.rejects(draft("append", { ...input, text: "conflicting" }), { code: "already-exists" });
    await assert.rejects(draft("append", content(created.draftId, 0, "different-op-qa-1")), { code: "aborted" });
    const resumed = await draft("resume");
    assert.equal(resumed.version, 1);
    assert.equal(resumed.turns.length, 1);
    assert.equal(resumed.turns[0].text, marker);
    assert.equal(resumed.turns[0].answer, "Respuesta ficticia con contexto autorizado.");
    assert.ok(Number.isFinite(resumed.turns[0].atMs));
    assert.equal(resumed.expiresAtMs, created.expiresAtMs);
    assert.equal((await db.collection("lumis_usage_qa").get()).empty, true);
    assert.equal((await db.collection("therapy_lumis_qa").get()).empty, true);
    assert.equal(JSON.stringify(resumed).includes("QA-DIARIO-ACTUAL"), false);
    await consent("grant", 0, "b-old");
    assert.equal((await draft("resume", { therapyId: "b-old" })).state, "empty");
    await assert.rejects(draft("append", { ...input, therapyId: "b-old" }), { code: "aborted" });

    for (const who of ["B", "A", "C"]) {
      const { idToken } = await credentials(app, who);
      const url = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/therapy_ai_drafts_qa/b-active`;
      const headers = { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
      assert.equal((await fetch(url, { headers })).status, 403);
      assert.equal((await fetch(url, { method: "PATCH", headers, body: "{}" })).status, 403);
    }
    const discard = { draftId: created.draftId, version: 1 };
    assert.equal((await draft("discard", discard)).state, "empty");
    assert.equal((await draft("discard", discard)).state, "empty");
    const archived = (await ref.get()).data();
    assert.equal(archived.reason, "discarded");
    assert.equal(archived.state, "archived");
    assert.equal(archived.turns, undefined);
    assert.equal(archived.openOperationId, undefined);
    assert.ok(archived.archivedAt.toMillis() >= archived.createdAt.toMillis());
    await assert.rejects(draft("create", create), { code: "aborted" });
    await assert.rejects(draft("append", input), { code: "aborted" });
    const next = await open("start-draft-qa-2");
    assert.notEqual(next.draftId, created.draftId);
    assert.deepEqual(next.turns, []);
    await draft("append", content(next.draftId, 0, "question-op-qa-1", "¿Pregunta sintética?"));
    assert.deepEqual((await draft("resume")).turns.map(turn => turn.answer),
      ["Pregunta ficticia con contexto autorizado."]);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("revocation and reassignment fence a deferred write and expiry clears text", { skip: !enabled || metered }, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  const ref = db.doc("therapy_ai_drafts_qa/b-active");
  const therapy = db.doc("terapias/b-active");
  const { auth } = await credentials(app, "B");
  async function deferred(data, change) {
    let enter, release;
    const entered = new Promise(resolve => { enter = resolve; });
    const released = new Promise(resolve => { release = resolve; });
    const running = manageAiDraft28({ auth, data: { action: "append", therapyId, ...data } },
      app, { waitForResponse: () => { enter(); return released; } });
    await Promise.race([entered, running.then(() => { throw Error("Missing deferred work."); })]);
    try { await change(); }
    finally { release(); }
    assert.deepEqual(await running, { state: "discarded" });
  }
  try {
    await consent("grant", 0);
    const start = await open("race-draft-qa-1");
    await draft("append", content(start.draftId));
    await deferred(content(start.draftId, 1, "race-turn-qa-1"), async () => {
      await consent("revoke", 1);
      assert.equal((await ref.get()).get("turns"), undefined);
      assert.equal((await ref.get()).get("reason"), "consent_changed");
      await deny(draft("resume"));
      await consent("grant", 2);
      assert.equal((await draft("resume")).state, "empty");
    });
    await assert.rejects(draft("append", content(start.draftId)), { code: "aborted" });
    const next = await open("race-draft-qa-2");
    await deferred(content(next.draftId), async () => {
      await therapy.update({ terapeutaId: "therapist-d" });
      await deny(draft("resume"));
      await therapy.update({ terapeutaId: "therapist-a" });
    });
    assert.equal((await draft("resume")).state, "empty");
    assert.equal((await ref.get()).get("reason"), "authority_changed");

    const expiry = await open("expire-draft-qa-1");
    await draft("append", content(expiry.draftId));
    const expiredAt = Date.now() - 1_000;
    await ref.update({ expiresAt: adminFirestore.Timestamp.fromMillis(expiredAt) });
    await assert.rejects(draft("append", content(expiry.draftId)), { code: "aborted" });
    assert.equal((await draft("resume")).state, "empty");
    assert.equal((await ref.get()).get("reason"), "expired");
    assert.equal((await ref.get()).get("turns"), undefined);

  } finally {
    await adminApps.deleteApp(app);
  }
});

test("draft flag off leaves consent and the manual diary available", { skip: enabled }, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  try {
    await consent("grant", 0);
    await assert.rejects(draft("resume"), { code: "failed-precondition" });
    await assert.rejects(runAiDraftCleanup28QA(app), { code: "failed-precondition" });
    assert.deepEqual((await httpCall("A", "readPrivacyProtectedTherapyPage", { therapyId, kind: "diary" })).items, []);
    await consent("revoke", 1);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("periodic cleanup pages by therapy, preserves ownership and confirmed records, and replays safely", {
  skip: !enabled || !cleanupEnabled || metered,
}, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const current = db.doc("therapy_ai_drafts_qa/b-active");
  const other = db.doc("therapy_ai_drafts_qa/b-old");
  const timestamp = adminFirestore.Timestamp;
  const prepare = (action, data) =>
    httpCall("B", "manageAiSummary28", { therapyId, action, ...data });
  try {
    await consent("grant", 0);
    await consent("grant", 0, "b-old");
    const first = await open("retention-active-1");
    const second = await open("retention-other-01", { therapyId: "b-old" });
    await draft("append", content(first.draftId));
    await draft("append", { ...content(second.draftId), therapyId: "b-old" });
    const until = Date.now() + 60_000;
    await current.update({ expiresAt: timestamp.fromMillis(until) });
    const previous = await current.get();
    await assert.rejects(runCli(false), { code: 1 });
    assert.ok((await current.get()).updateTime.isEqual(previous.updateTime));
    assert.deepEqual(await runAiDraftCleanup28QA(app, { nowMs: until - 1, limit: 1 }),
      { scanned: 1, archived: 0, nextCursor: "b-active" });

    await db.doc("terapias/b-old").update({ terapeutaId: "therapist-d" });
    const page = await runAiDraftCleanup28QA(app, { nowMs: until, limit: 1 });
    assert.deepEqual(page, { scanned: 1, archived: 1, nextCursor: "b-active" });
    assert.equal((await current.get()).get("reason"), "expired");
    assert.equal((await other.get()).get("state"), "active");
    const rest = await runAiDraftCleanup28QA(app, { nowMs: until, cursor: page.nextCursor, limit: 1 });
    assert.deepEqual(rest, { scanned: 1, archived: 1, nextCursor: null });
    const archived = await other.get();
    assert.equal(archived.get("reason"), "authority_changed");
    assert.equal(archived.get("ownerUid"), accounts.B.uid);
    assert.equal(archived.get("id"), second.draftId);
    assert.equal(archived.get("turns"), undefined);
    assert.equal(archived.get("summaryPreview"), undefined);
    assert.deepEqual(await runAiDraftCleanup28QA(app), { scanned: 0, archived: 0, nextCursor: null });
    assert.ok((await other.get()).updateTime.isEqual(archived.updateTime));

    const audit = current.collection("retention").doc(first.draftId);
    const confirmable = await open("retention-confirm");
    assert.deepEqual(Object.keys((await audit.get()).data()).sort(),
      ["archivedAt", "generation", "reason", "version"]);
    assert.equal((await audit.get()).get("reason"), "expired");
    await draft("append", content(confirmable.draftId));
    const ids = { draftId: confirmable.draftId, draftVersion: 1 };
    const preview = await prepare("prepare", ids);
    const edited = await prepare("edit", {
      ...ids, previewId: preview.previewId, revision: preview.revision,
      operationId: "retention-edit-01", emotion: "Calma", intensity: 4, notes: "Ficha sintética",
    });
    const [saved] = await Promise.all([
      prepare("confirm", {
        ...ids, previewId: edited.previewId, revision: edited.revision,
        operationId: "retention-save-01", confirm: true,
      }),
      runAiDraftCleanup28QA(app),
    ]);
    const savedRefs = [db.doc(`therapy_ai_summaries_qa/${saved.summaryId}`),
      db.doc(`therapy_ai_conversations_qa/${saved.summaryId}`)];
    const snapshots = await db.getAll(...savedRefs);
    assert.ok(snapshots.every(snapshot => snapshot.exists));

    const expiring = await open("retention-resume-01");
    await draft("append", content(expiring.draftId));
    await current.update({ expiresAt: timestamp.fromMillis(Date.now() - 1) });
    const [resumed] = await Promise.all([
      draft("resume"),
      runAiDraftCleanup28QA(app),
      runAiDraftCleanup28QA(app),
    ]);
    assert.equal(resumed.state, "empty");
    assert.equal((await current.get()).get("reason"), "expired");
    assert.equal((await current.get()).get("turns"), undefined);

    const revoked = await open("retention-revoke-01");
    await draft("append", content(revoked.draftId));
    await Promise.all([consent("revoke", 1), runAiDraftCleanup28QA(app)]);
    assert.equal((await current.get()).get("reason"), "consent_changed");
    await consent("grant", 2);
    assert.equal((await draft("resume")).state, "empty");

    const pending = await open("retention-cli-01");
    await draft("append", content(pending.draftId));
    await current.update({ expiresAt: timestamp.fromMillis(Date.now() - 1) });
    await db.doc("runtime_controls/privacy_17").update({ enabled: false });
    const suspended = await current.get();
    assert.deepEqual(await runAiDraftCleanup28QA(app), { scanned: 1, archived: 0, nextCursor: null });
    assert.ok((await current.get()).updateTime.isEqual(suspended.updateTime));
    await db.doc("runtime_controls/privacy_17").update({ enabled: true });
    assert.deepEqual(JSON.parse((await runCli(true)).stdout), { scanned: 1, archived: 1, more: false });
    assert.deepEqual(JSON.parse((await runCli(true)).stdout), { scanned: 0, archived: 0, more: false });
    const traces = (await current.collection("retention").get()).docs.map(doc => doc.id);
    assert.ok(traces.includes(first.draftId) && traces.includes(pending.draftId));
    assert.ok(traces.every(id => [first.draftId, expiring.draftId, pending.draftId].includes(id)));
    const finalSnapshots = await db.getAll(...savedRefs);
    assert.ok(finalSnapshots.every((row, i) => row.updateTime.isEqual(snapshots[i].updateTime)));
  } finally {
    await adminApps.deleteApp(app);
  }
});

async function grantSession(app, therapy, sessionId, confirmationOrder = 1) {
  const db = adminFirestore.getFirestore(app);
  await db.doc(`citas/${sessionId}`).set({
    pacienteUid: accounts.B.uid, terapiaId: therapy,
    estado: "confirmada", paymentStatus: "confirmed",
  });
  await applySessionBudget(app, { therapyId: therapy, sessionId,
    kind: "confirmed", confirmationOrder });
  return db.doc(`therapy_lumis_qa/${therapy}`);
}

async function pauseTurn(app, auth, input, hook = "waitForResponse") {
  let enter, release;
  const entered = new Promise(resolve => { enter = resolve; });
  const released = new Promise(resolve => { release = resolve; });
  const result = manageAiDraft28({ auth, data: { ...input, action: "append", therapyId } }, app,
    { [hook]: () => { enter(); return released; } });
  await Promise.race([entered, result.then(() => { throw new Error("Missing deferred turn."); })]);
  return { result, release };
}

test("metered chat reserves an isolated session budget and commits weighted usage once", {
  skip: !enabled || !metered,
}, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const usage = db.collection("lumis_usage_qa");
  try {
    await consent("grant", 0);
    await consent("grant", 0, "b-old");
    const start = await open("metered-start-test");
    const input = content(start.draftId, 0, "metered-turn-01", "Pregunta QA?");
    await assert.rejects(draft("append", input), { code: "failed-precondition" });
    assert.equal((await usage.get()).empty, true);
    const balance = await grantSession(app, therapyId, "metered-session");
    const other = await grantSession(app, "b-old", "metered-old-session");
    assert.equal((await balance.get()).get("remainingBudgetMicros"), 2_000_000);
    await deny(draft("append", input, "C"));
    await deny(draft("append", input, "A"));
    await assert.rejects(draft("append", { ...input, therapyId: "b-old" }), { code: "aborted" });
    const responses = await Promise.all([draft("append", input), draft("append", input)]);
    assert.ok(responses.some(reply => reply.state === "saved"));
    assert.equal((await draft("append", input)).state, "saved");
    const resumed = await draft("resume");
    assert.equal(resumed.turns.length, 1);
    const [row] = (await usage.get()).docs;
    assert.equal((await usage.get()).size, 1);
    assert.equal(row.get("status"), "settled");
    assert.equal(row.get("actualUsage.cachedInput"), 64);
    const actualInput = 64 + 4 + Buffer.byteLength(input.text);
    const actualOutput = Buffer.byteLength(resumed.turns[0].answer);
    const micros = (actualInput - 64) * 2 + 32 + actualOutput * 8;
    assert.equal(row.get("actualUsage.input"), actualInput);
    assert.equal(row.get("actualUsage.output"), actualOutput);
    assert.equal(row.get("chargedMicros"), micros);
    assert.equal(row.get("actualMicros"), micros);
    assert.equal(row.get("limitExceeded"), false);
    assert.equal((await balance.get()).get("remainingBudgetMicros"), 2_000_000 - micros);
    assert.equal((await balance.get()).get("heldBudgetMicros"), 0);
    assert.equal((await other.get()).get("remainingBudgetMicros"), 2_000_000);
    assert.equal(JSON.stringify(row.data()).includes(input.text), false);

    await balance.update({ remainingBudgetMicros: 1 });
    await assert.rejects(draft("append", content(start.draftId, 1, "metered-poor-qa")), {
      code: "resource-exhausted",
    });
    assert.equal((await draft("resume")).turns.length, 1);
    assert.equal((await usage.get()).size, 1);
    assert.equal((await balance.get()).get("remainingBudgetMicros"), 1);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("metered chat reconciles delayed evidence without charging after revocation or cancellation", {
  skip: !enabled || !metered,
}, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const { auth } = await credentials(app, "B");
  const usage = db.collection("lumis_usage_qa");
  const balances = async () => (await usage.get()).docs.map(doc => doc.data());
  try {
    await consent("grant", 0);
    const start = await open("metered-late-test");
    const balance = await grantSession(app, therapyId, "metered-session");
    const pending = await pauseTurn(app, auth, content(start.draftId, 0, "metered-recover-01"));
    try {
      const [active] = await balances();
      assert.equal(active.status, "in_flight");
      assert.ok((await balance.get()).get("heldBudgetMicros") > 0);
      assert.equal((await recoverDueLumisUsage(app, active.recoveryAtMs))[0].status, "billing_unknown");
      assert.equal((await balances())[0].status, "billing_unknown");
    } finally { pending.release(); }
    assert.equal((await pending.result).state, "saved");
    assert.equal((await balances())[0].status, "settled");

    const noUse = await pauseTurn(app, auth, content(start.draftId, 1, "metered-no-use-01"), "beforeFixture");
    const prior = (await balance.get()).get("remainingBudgetMicros");
    try { await consent("revoke", 1); } finally { noUse.release(); }
    assert.equal((await noUse.result).state, "discarded");
    assert.ok((await balances()).some(row => row.actualMicros === 0 && row.chargedMicros === 0));
    assert.equal((await balance.get()).get("remainingBudgetMicros"), prior);
    assert.equal((await balance.get()).get("heldBudgetMicros"), 0);

    await consent("grant", 2);
    const second = await open("metered-regrant-test");
    const revoking = await pauseTurn(app, auth, content(second.draftId, 0, "metered-revoke-01"));
    try { await consent("revoke", 3); } finally { revoking.release(); }
    assert.equal((await revoking.result).state, "discarded");
    assert.ok((await balances()).some(row => row.actualMicros > 0 && row.chargedMicros === 0));
    assert.equal((await balance.get()).get("remainingBudgetMicros"), prior);

    await consent("grant", 4);
    const third = await open("metered-cancel-test");
    const cancelled = await pauseTurn(app, auth, content(third.draftId, 0, "metered-cancel-01"));
    try {
      await db.doc("citas/metered-session").update({ estado: "cancelada" });
      await applySessionBudget(app, { therapyId, sessionId: "metered-session", kind: "cancelled" });
      await grantSession(app, therapyId, "metered-fresh-session", 2);
    } finally { cancelled.release(); }
    assert.equal((await cancelled.result).state, "discarded");
    assert.equal((await draft("resume")).turns.length, 0);
    assert.equal((await balance.get()).get("heldBudgetMicros"), 0);
    assert.equal((await balance.get()).get("remainingBudgetMicros"), 2_000_000);
    assert.equal((await balances()).filter(row => row.actualMicros > 0 && row.chargedMicros === 0).length, 2);

    const failure = await manageAiDraft28({ auth, data: { ...content(third.draftId, 0, "metered-error-01"),
      action: "append", therapyId } }, app, { beforeFixture: () => { throw new Error("Synthetic interruption"); } });
    assert.equal(failure.state, "discarded");
    assert.ok((await balances()).some(row => row.sessionId === "metered-fresh-session" &&
      row.status === "failed" && row.actualMicros === 0 && row.chargedMicros === 0));
    assert.equal((await balance.get()).get("heldBudgetMicros"), 0);
    assert.equal((await balance.get()).get("remainingBudgetMicros"), 2_000_000);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("crisis assistance uses a single free pool per conversation and falls back without writes when exhausted", {
  skip: !enabled || !metered || !crisisEnabled,
}, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const usage = db.collection("lumis_usage_qa");
  const reports = db.collection("lumis_31_qa_events");
  const regular = db.doc(`therapy_lumis_qa/${therapyId}`);
  const pool = (id, path = therapyId) => db.doc(`therapy_lumis_qa/${path}/crisis/${id}`);
  try {
    await consent("grant", 0);
    await consent("grant", 0, "b-old");
    const first = await open("crisis-pool-start");
    const event = content(first.draftId, 0, "free-support-01", crisisText);
    await deny(draft("append", event, "C"));
    await assert.rejects(draft("append", { ...event, crisis: true }), { code: "invalid-argument" });
    assert.equal((await regular.get()).exists, false);
    const replies = await Promise.all([draft("append", event), draft("append", event)]);
    assert.ok(replies.some(reply => reply.state === "saved"));
    assert.equal((await draft("append", event)).state, "saved");
    const turn = (await draft("resume")).turns[0];
    assert.match(turn.answer, /servicios de emergencia/);
    assert.match(turn.answer, /alguien de confianza/);
    const initial = await pool(first.draftId).get();
    assert.equal(initial.get("configuration.lumis"), 50);
    assert.equal(initial.get("configuration.budgetMicros"), 1_000_000);
    assert.ok(initial.get("remainingBudgetMicros") < 1_000_000);
    assert.equal(initial.get("heldBudgetMicros"), 0);
    assert.equal((await regular.get()).exists, false);
    const [row] = (await usage.get()).docs;
    assert.equal((await usage.get()).size, 1);
    assert.equal(row.get("crisis"), true);
    assert.equal(row.get("chargedMicros"), 0);
    assert.ok(row.get("actualMicros") > 0);
    assert.equal(row.get("actualMicros"), row.get("crisisSpentMicros"));
    if (process.env.ENABLE_LUMIS_31_REPORT_QA === "true") {
      const [report] = (await reports.get()).docs;
      assert.equal((await reports.get()).size, 1);
      assert.equal(report.get("crisis"), true);
      assert.equal(report.get("patientDebitPenMicros"), 0);
      assert.equal(report.get("observedPenMicros"), row.get("actualMicros"));
      assert.equal(JSON.stringify(report.data()).includes(crisisText), false);
      assert.equal(report.get("therapyId"), undefined);
    }

    await grantSession(app, therapyId, "crisis-regular-session");
    await regular.update({ remainingBudgetMicros: 0 });
    await assert.rejects(draft("append", content(first.draftId, 1, "regular-exhausted-01")), {
      code: "resource-exhausted",
    });
    const second = await draft("append", content(first.draftId, 1, "free-support-02", crisisText));
    assert.equal(second.state, "saved");
    assert.equal((await regular.get()).get("remainingBudgetMicros"), 0);
    assert.equal((await regular.collection("crisis").get()).size, 1);

    await pool(first.draftId).update({ remainingBudgetMicros: 0 });
    const exhausted = await pool(first.draftId).get();
    const before = (await usage.get()).size;
    const fallback = await draft("append", content(first.draftId, 2, "free-fixed-qa1", crisisText));
    assert.deepEqual(fallback, { state: "support", message: turn.answer });
    assert.equal((await usage.get()).size, before);
    assert.ok((await pool(first.draftId).get()).updateTime.isEqual(exhausted.updateTime));
    assert.equal((await draft("resume")).turns.length, 2);

    const other = await open("crisis-other-start", { therapyId: "b-old" });
    assert.equal((await draft("append", {
      ...content(other.draftId, 0, "other-free-support", crisisText), therapyId: "b-old",
    })).state, "saved");
    assert.equal((await pool(first.draftId, "b-old").get()).exists, false);
    assert.equal((await pool(other.draftId, "b-old").get()).get("configuration.lumis"), 50);
    await draft("discard", { draftId: first.draftId, version: 2 });
    const replacement = await open("crisis-restart-qa");
    assert.equal((await draft("append", content(replacement.draftId, 0, "new-free-support", crisisText))).state, "saved");
    assert.equal((await pool(first.draftId).get()).get("remainingBudgetMicros"), 0);
    assert.ok((await pool(replacement.draftId).get()).get("remainingBudgetMicros") > 0);
    assert.equal((await regular.get()).get("remainingBudgetMicros"), 0);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("revoking consent discards a late crisis result and preserves observed cost without patient debit", {
  skip: !enabled || !metered || !crisisEnabled,
}, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const { auth } = await credentials(app, "B");
  try {
    await consent("grant", 0);
    const start = await open("crisis-revoke-start");
    const regular = await grantSession(app, therapyId, "crisis-regular-session");
    const pending = await pauseTurn(app, auth, content(start.draftId, 0, "free-revoke-qa1", crisisText));
    try {
      const [flight] = (await db.collection("lumis_usage_qa").get()).docs;
      const recovered = await recoverDueLumisUsage(app, flight.get("crisisRecoveryAtMs"));
      assert.deepEqual(recovered, [{ operationId: flight.id, status: "billing_unknown" }]);
      await consent("revoke", 1);
    } finally { pending.release(); }
    assert.deepEqual(await pending.result, { state: "discarded" });
    await deny(draft("resume"));
    const [op] = (await db.collection("lumis_usage_qa").get()).docs;
    assert.equal(op.get("status"), "closed");
    assert.equal(op.get("crisis"), true);
    assert.ok(op.get("actualMicros") > 0);
    assert.equal(op.get("chargedMicros"), 0);
    assert.equal((await regular.get()).get("remainingBudgetMicros"), 2_000_000);
    assert.equal((await regular.collection("crisis").doc(start.draftId).get()).get("heldBudgetMicros"), 0);
    await consent("grant", 2);
    assert.equal((await draft("resume")).state, "empty");
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("crisis flag off leaves the ordinary budget path and creates no crisis records", {
  skip: !enabled || !metered || crisisEnabled,
}, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  try {
    await consent("grant", 0);
    const first = await open("crisis-disabled-qa");
    const balance = await grantSession(app, therapyId, "crisis-disabled-session");
    await balance.update({ remainingBudgetMicros: 0 });
    await assert.rejects(draft("append", content(first.draftId, 0, "flag-off-crisis", crisisText)), {
      code: "resource-exhausted",
    });
    assert.equal((await db.collection("lumis_usage_qa").get()).empty, true);
    assert.equal((await balance.collection("crisis").get()).empty, true);
    assert.equal((await db.collection("lumis_31_qa_events").get()).empty, true);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("only the current authorized draft can opt into separate public balance projections", {
  skip: !enabled || !metered,
}, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const balanceOn = process.env.ENABLE_AI_DRAFT_BALANCE_28_QA === "true";
  try {
    await consent("grant", 0);
    const balance = await grantSession(app, therapyId, "balance-projection-session");
    await balance.update({ remainingBudgetMicros: 1_000_000, heldBudgetMicros: 200_000 });
    const start = await open("balance-projection-qa");
    const scope = { withBalances: true };
    await deny(draft("resume", scope, "A"));
    await deny(draft("resume", scope, "C"));
    await assert.rejects(draft("resume", { withBalances: "true" }), { code: "invalid-argument" });
    assert.equal((await draft("resume")).balances, undefined);
    const initial = await draft("resume", scope);
    if (!balanceOn) {
      assert.equal(initial.balances, undefined);
      return;
    }
    assert.deepEqual(initial.balances.regular, { status: "available", version: 1, lumis: 40, percent: 40 });
    if (crisisEnabled) {
      assert.deepEqual(initial.balances.crisis, { status: "no_grant", maxLumis: 50 });
      assert.match(initial.balances.supportMessage, /alguien de confianza/);
      const reserve = balance.collection("crisis").doc(start.draftId);
      await reserve.set({
        status: "active", configuration: { currency: "PEN", version: 1, lumis: 50, budgetMicros: 1_000_000 },
        remainingBudgetMicros: 500_000, heldBudgetMicros: 100_000,
      });
      const before = await reserve.get();
      const next = await draft("resume", scope);
      assert.deepEqual(next.balances.crisis, { status: "available", maxLumis: 50, lumis: 20 });
      assert.ok((await reserve.get()).updateTime.isEqual(before.updateTime));
      assert.equal((await db.collection("lumis_usage_qa").get()).empty, true);
    } else {
      assert.equal(initial.balances.crisis, undefined);
    }
    await consent("revoke", 1);
    await deny(draft("resume", scope));
  } finally {
    await adminApps.deleteApp(app);
  }
});

const crisisReminderEnabled = process.env.ENABLE_NOTIFICATION_CENTER_30_CRISIS_REMINDERS_QA === "true";
const alertsEnabled = process.env.ENABLE_AI_DRAFT_ALERTS_28_QA === "true";
const { captureUrgentEmail30QA, tickUrgentReminder30QA, runNotificationSchedule30QA } = require("../functions/src/notifications/inbox30");
const alertConsent = (action = "status", revision, who = "B", therapy = therapyId) =>
  httpCall(who, "manageCrisisAlertConsent28", {
    therapyId: therapy, action, ...(action === "status" ? {} : { revision }),
    ...(action === "grant" ? { confirm: true } : {}),
  });
const crisisInbox = (who = "A", mode = "psychologist") =>
  httpCall(who, "listNotificationCenter30", { mode });
const reviewCrisis = (id, who = "A", mode = "psychologist") =>
  httpCall(who, "confirmNotificationCenter30Review", { mode, id });

test("consented crisis notice is generic, scoped to the linked professional and idempotent", {
  skip: !enabled || !metered || !crisisEnabled || !alertsEnabled,
}, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  try {
    assert.deepEqual(await alertConsent(), { enabled: false, revision: 0 });
    await deny(alertConsent("status", undefined, "A"));
    await deny(alertConsent("grant", 0, "C"));
    await deny(alertConsent("status", undefined, "B", "a-personal"));
    await assert.rejects(httpCall("B", "manageCrisisAlertConsent28", {
      action: "grant", therapyId, revision: 0, confirm: false,
    }), { code: "invalid-argument" });
    await consent("grant", 0);
    const start = await open("crisis-alert-start");
    const send = (version, id) => draft("append", content(start.draftId, version, id, crisisText));
    assert.equal((await send(0, "no-consent-alert")).state, "saved");
    assert.deepEqual((await crisisInbox()).items, []);
    await alertConsent("grant", 0);
    await Promise.all([send(1, "first-alert-case"), send(1, "first-alert-case")]);
    assert.equal((await send(2, "second-alert-case")).state, "saved");
    const { items, unreadCount } = await crisisInbox();
    assert.equal(items.length, 1);
    assert.equal(unreadCount, 1);
    const [notice] = items;
    assert.equal(notice.title, "Aviso urgente de prueba");
    assert.equal(notice.canConfirmReview, true);
    assert.equal(JSON.stringify(notice).includes(therapyId), false);
    assert.deepEqual((await crisisInbox("D")).items, []);
    assert.deepEqual((await crisisInbox("B", "patient")).items, []);
    await deny(reviewCrisis(notice.id, "D"));
    await deny(reviewCrisis(notice.id, "A", "patient"));
    const source = db.doc(`notification_center_qa/${accounts.A.uid}/roles/psychologist/items/${notice.id}`);
    const target = { recipientUid: accounts.A.uid, mode: "psychologist", id: notice.id };
    assert.equal((await captureUrgentEmail30QA(app, target)).status, "captured");
    const [email] = (await source.collection("email_captures").get()).docs;
    assert.deepEqual(Object.keys(email.data()).sort(), ["body", "link", "occurredAt", "reference", "subject"]);
    assert.equal(JSON.stringify(email.data()).includes(crisisText), false);
    assert.equal(JSON.stringify(email.data()).includes(therapyId), false);
    const [projection] = (await db.collection("notification_center_30_operations_qa").get()).docs;
    for (const key of ["crisisAlert", "alertRevision", "therapyId", "draftId", "patientUid", "professionalUid", "body"]) {
      assert.equal(projection.get(key), undefined);
    }
    assert.equal(projection.get("reminderState"), crisisReminderEnabled ? "waiting" : "not_applicable");
    if (!crisisReminderEnabled) {
      const before = await source.collection("reminder_state").doc("urgent").get();
      assert.equal((await tickUrgentReminder30QA(app, target)).status, "not_queued");
      assert.equal(before.exists, false);
      assert.equal((await before.ref.get()).exists, false);
    }
    assert.equal((await db.collection("therapy_ai_record_shares_qa").get()).empty, true);
    assert.equal((await db.doc(`therapy_diary_consents/${therapyId}`).get()).exists, false);
    const first = await reviewCrisis(notice.id);
    assert.deepEqual(await reviewCrisis(notice.id), first);
    assert.equal((await reviewCrisis(notice.id)).reviewedAtMs, first.reviewedAtMs);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("crisis alert revisions fence grant, revoke and reassignment races while help remains", {
  skip: !enabled || !metered || !crisisEnabled || !alertsEnabled,
}, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const { auth } = await credentials(app, "B");
  try {
    await consent("grant", 0);
    const start = await open("crisis-race-start");
    const turn = (version, id) => content(start.draftId, version, id, crisisText);
    const delayed = await pauseTurn(app, auth, turn(0, "consent-granted-late"));
    try { await alertConsent("grant", 0); } finally { delayed.release(); }
    assert.equal((await delayed.result).state, "saved");
    assert.deepEqual((await crisisInbox()).items, []);
    const revoking = await pauseTurn(app, auth, turn(1, "consent-revoked-late"));
    try {
      await alertConsent("revoke", 1);
      await alertConsent("grant", 2);
    } finally { revoking.release(); }
    assert.equal((await revoking.result).state, "saved");
    assert.deepEqual((await crisisInbox()).items, []);

    const reserve = db.doc(`therapy_lumis_qa/${therapyId}/crisis/${start.draftId}`);
    await reserve.update({ remainingBudgetMicros: 0 });
    const result = await draft("append", turn(2, "free-notice-fallback"));
    assert.equal(result.state, "support");
    assert.match(result.message, /servicios de emergencia/);
    const [seen] = (await crisisInbox()).items;
    assert.ok(seen.id);
    await alertConsent("revoke", 3);
    assert.deepEqual(await crisisInbox(), { items: [], unreadCount: 0, nextCursor: null });
    await deny(reviewCrisis(seen.id));
    await deny(httpCall("A", "markNotificationCenter30Read", { mode: "psychologist", id: seen.id }));
    const target = { recipientUid: accounts.A.uid, mode: "psychologist", id: seen.id };
    assert.equal((await captureUrgentEmail30QA(app, target)).status, "suppressed");
    assert.equal((await draft("append", turn(2, "free-after-revocation"))).state, "support");
    await alertConsent("grant", 4);
    assert.equal((await draft("append", turn(2, "repeat-after-regrant"))).state, "support");
    assert.deepEqual((await crisisInbox()).items, []);
    await db.doc("terapias/b-active").update({ terapeutaId: "therapist-d" });
    assert.deepEqual((await crisisInbox("D")).items, []);
    assert.deepEqual((await alertConsent()).enabled, false);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("alert flag off leaves crisis support available and queues no notices", {
  skip: !enabled || !metered || !crisisEnabled || alertsEnabled ||
    process.env.ENABLE_NOTIFICATION_CENTER_30_QA !== "true",
}, async () => {
  const app = await seedPrivacy17();
  try {
    await assert.rejects(alertConsent("grant", 0), { code: "failed-precondition" });
    await consent("grant", 0);
    const start = await open("alerts-flag-off-qa");
    assert.equal((await draft("append", content(start.draftId, 0, "flags-off-support", crisisText))).state, "saved");
    assert.match((await draft("resume")).turns[0].answer, /servicios de emergencia/);
    assert.deepEqual((await crisisInbox()).items, []);
    const db = adminFirestore.getFirestore(app);
    assert.equal((await db.collection("notification_center_30_schedule_qa").get()).empty, true);
    assert.equal((await db.collection("notification_center_30_operations_qa").get()).empty, true);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("crisis reminders reuse the timed runner, recheck consent, and never charge Lumis", {
  skip: !enabled || !metered || !crisisEnabled || !alertsEnabled || !crisisReminderEnabled,
}, async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const minute = 60_000;
  const queue = db.collection("notification_center_30_schedule_qa");
  const runAt = (now, simulateFailure = false) =>
    runNotificationSchedule30QA(app, { clock: () => now, simulateFailure });
  const crisisEpisode = async (id) => {
    const start = await open(id);
    assert.equal((await draft("append", content(start.draftId, 0, id + "-turn", crisisText))).state, "saved");
    const [notice] = (await crisisInbox()).items;
    const source = db.doc(`notification_center_qa/${accounts.A.uid}/roles/psychologist/items/${notice.id}`);
    return {
      notice, start, source,
      ops: db.doc(`notification_center_30_operations_qa/${(await source.get()).get("operationsReference")}`),
      captures: source.collection("email_captures"),
    };
  };
  const ledgerState = async () => (await db.collection("lumis_usage_qa").get()).docs
    .map(doc => [doc.id, doc.updateTime.toMillis(), doc.get("chargedMicros")]);
  try {
    await consent("grant", 0);
    await alertConsent("grant", 0);
    const first = await crisisEpisode("reminders-crisis-first");
    const t0 = first.notice.createdAtMs;
    const ledger = await ledgerState();
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0][2], 0);
    assert.equal((await first.ops.get()).get("reminderState"), "waiting");
    assert.equal((await queue.where("crisisDueAtMs", "==", t0 + 15 * minute).get()).size, 1);

    const target = { id: first.notice.id, recipientUid: accounts.A.uid, mode: "psychologist" };
    assert.deepEqual((await runAt(t0 + 1)).outcomes, { captured: 1 });
    const flag = "ENABLE_NOTIFICATION_CENTER_30_CRISIS_REMINDERS_QA";
    const pending = (await queue.where("crisisDueAtMs", "==", t0 + 15 * minute).get()).docs[0];
    process.env[flag] = "false";
    try {
      const existing = await first.source.collection("reminder_state").doc("urgent").get();
      assert.deepEqual(await tickUrgentReminder30QA(app, target, { clock: () => t0 + 15 * minute }),
        { status: "disabled" });
      assert.equal((await existing.ref.get()).exists, false);
      assert.deepEqual((await runAt(t0 + 15 * minute)).outcomes, {});
      assert.ok((await pending.ref.get()).updateTime.isEqual(pending.updateTime));
    } finally { process.env[flag] = "true"; }

    await deny(tickUrgentReminder30QA(app, { ...target, mode: "patient" }));
    assert.deepEqual(await tickUrgentReminder30QA(app, { ...target, recipientUid: accounts.D.uid }),
      { status: "not_queued" });
    await httpCall("A", "markNotificationCenter30Read", { mode: "psychologist", id: first.notice.id });
    const marked = (await crisisInbox()).items[0];
    assert.ok(marked.readAtMs > 0 && marked.reviewedAtMs === null);
    assert.deepEqual((await runAt(t0 + 15 * minute - 1)).outcomes, {});
    const sameTick = await Promise.all([runAt(t0 + 15 * minute), runAt(t0 + 15 * minute)]);
    assert.equal(sameTick.reduce((sum, result) => sum + (result.outcomes.captured ?? 0), 0), 1);
    assert.equal((await first.ops.get()).get("nextReminderAtMs"), t0 + 60 * minute);

    const late = t0 + 120 * minute;
    assert.deepEqual((await runAt(late)).outcomes, { captured: 1 });
    assert.deepEqual((await runAt(late)).outcomes, {});
    assert.equal((await first.ops.get()).get("nextReminderAtMs"), late + 240 * minute);
    assert.equal((await first.captures.get()).size, 3);
    for (const record of (await first.captures.get()).docs) {
      assert.deepEqual(Object.keys(record.data()).sort(), ["body", "link", "occurredAt", "reference", "subject"]);
      assert.equal(JSON.stringify(record.data()).includes(crisisText), false);
    }

    const due = late + 240 * minute;
    for (let retry = 0; retry < 3; retry++) {
      assert.deepEqual((await runAt(due + retry * minute, true)).outcomes,
        { [retry < 2 ? "retryable" : "failed"]: 1 });
    }
    assert.equal((await first.source.collection("email_outbox").doc("reminder-3").get()).get("attempts"), 3);
    assert.equal((await first.captures.get()).size, 3);
    assert.deepEqual((await runAt(due + 242 * minute, true)).outcomes, { retryable: 1 });
    await alertConsent("revoke", 1);
    assert.deepEqual((await runAt(due + 243 * minute)).outcomes, { stopped: 1 });
    assert.equal((await first.ops.get()).get("reminderStopReason"), "authorization_changed");
    assert.equal((await first.ops.get()).get("lastReminderState"), "suppressed");
    assert.equal((await queue.get()).size, 0);
    assert.deepEqual(await ledgerState(), ledger);

    await draft("discard", { draftId: first.start.draftId, version: 1 });
    await alertConsent("grant", 2);
    const config = db.doc("runtime_controls/notification_center_30_reminders");
    await config.set({ version: "crisis-policy-v2" });
    await config.collection("versions").doc("crisis-policy-v2").set({
      version: "crisis-policy-v2", firstMinutes: 20, secondMinutes: 70, repeatMinutes: 250,
    });
    const second = await crisisEpisode("reminders-crisis-second");
    const t1 = second.notice.createdAtMs;
    assert.equal((await second.source.get()).get("reminderPolicy.version"), "crisis-policy-v2");
    assert.equal((await queue.where("crisisDueAtMs", "==", t1 + 20 * minute).get()).size, 1);
    assert.deepEqual((await runAt(t1 + 1)).outcomes, { captured: 1 });
    const beforeReview = await ledgerState();
    await reviewCrisis(second.notice.id);
    assert.deepEqual((await runAt(t1 + 40 * minute)).outcomes, { stopped: 1 });
    assert.equal((await second.ops.get()).get("reminderStopReason"), "already_reviewed");
    assert.equal((await second.captures.get()).size, 1);
    assert.equal((await queue.get()).size, 0);
    assert.deepEqual(await ledgerState(), beforeReview);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("provider contract fences unverified and revoked results with synthetic billing", {
  skip: !enabled || !metered || process.env.ENABLE_AI_PROVIDER_CONTRACT_28_QA !== "true",
}, async () => {
  const app = await seedPrivacy17({ currentShared: false });
  const db = adminFirestore.getFirestore(app);
  const { auth } = await credentials(app, "B");
  try {
    await consent("grant", 0);
    const first = await open("provider-start-001");
    const balance = await grantSession(app, therapyId, "provider-session-1");
    const valid = content(first.draftId, 0, "provider-valid-001", "Un ejemplo sintético");
    assert.equal((await draft("append", valid)).state, "saved");
    assert.equal((await draft("append", valid)).state, "saved");
    assert.equal((await db.collection("lumis_usage_qa").get()).size, 1);
    const remaining = (await balance.get()).get("remainingBudgetMicros");
    await deny(draft("append", {...valid, therapyId: "b-old"}));

    const invoke = async (id, transport, timeoutMs) => manageAiDraft28({ auth,
      data: { ...content(first.draftId, 1, id), action: "append", therapyId } }, app,
    { providerTransport: transport, providerTimeoutMs: timeoutMs });
    assert.deepEqual(await invoke("provider-bad-001", () => ({answer: "sin uso"})), {state:"discarded"});
    assert.deepEqual(await draft("append", content(first.draftId, 1,
      "provider-bad-001")), {state:"discarded"});
    assert.deepEqual(await invoke("provider-error-001", () => { throw Error("fallo sintético"); }), {state:"discarded"});
    assert.deepEqual(await invoke("provider-timeout-001", () => new Promise(() => {}), 5), {state:"discarded"});
    const unknown = (await db.collection("lumis_usage_qa").get()).docs.map(x => x.data())
      .filter(x => x.status === "in_flight");
    assert.equal(unknown.length, 3);
    assert.equal((await balance.get()).get("remainingBudgetMicros"), remaining);
    assert.ok((await balance.get()).get("heldBudgetMicros") > 0);
    assert.equal((await draft("resume")).turns.length, 1);
    const recovery = await recoverDueLumisUsage(app, Math.max(...unknown.map(x => x.recoveryAtMs)));
    assert.equal(recovery.filter(x => x.status === "billing_unknown").length, 3);

    const pending = await pauseTurn(app, auth, content(first.draftId, 1, "provider-revoke-001"));
    try { await consent("revoke", 1); } finally { pending.release(); }
    assert.deepEqual(await pending.result, {state:"discarded"});
    const rows = (await db.collection("lumis_usage_qa").get()).docs.map(x => x.data());
    assert.equal(rows.filter(x => x.status === "closed" && x.actualMicros > 0 && x.chargedMicros === 0).length, 1);
    assert.equal((await balance.get()).get("remainingBudgetMicros"), remaining);
    assert.equal((await db.doc("therapy_ai_drafts_qa/b-active").get()).get("turns"), undefined);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("OpenAI QA joins authorized draft, ceiling and observed usage", {
  skip: !enabled || process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA !== "true",
}, async () => {
  const app = await seedPrivacy17({currentShared: false});
  const db = adminFirestore.getFirestore(app);
  const {auth} = await credentials(app, "B");
  let calls = 0;
  let fail = false;
  const policy = {status:"approved", provider:"openai", version:"synthetic-v1",
    model:"synthetic-model", allowedModels:["synthetic-model"],
    source:"https://example.test/rates", fxSource:"synthetic", taxReference:"synthetic",
    validFromMs:Date.now()-1000, validUntilMs:Date.now()+120000,
    fxMicroPenPerUsd:4_000_000, taxPpm:180_000, inputNanoUsd:100,
    cachedInputNanoUsd:10, outputNanoUsd:500,
    countCostStatus:"approved_fixed", countCostPenMicros:0,
    countCostReference:"synthetic-only"};
  const adapter = {policy, async fetch(endpoint, request) {
    if (endpoint.endsWith("/input_tokens")) {
      return {ok:true, json:async () => ({input_tokens:40})};
    }
    calls++;
    const body = JSON.parse(request.body);
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 96);
    assert.equal(body.model, policy.model);
    assert.equal("Authorization" in request.headers, false);
    if (fail) return {ok:false};
    return {ok:true, async json() {
      return {id:"resp_synthetic", status:"completed", model:policy.model,
        usage:{input_tokens:40, output_tokens:10, total_tokens:50, input_tokens_details:{cached_tokens:5},
          output_tokens_details:{reasoning_tokens:2}},
        output:[{type:"message", role:"assistant",
          content:[{type:"output_text", text:"Gracias por registrar cómo te sientes."}]}]};
    }};
  }};
  const invoke = (turn, transport = adapter) => manageAiDraft28({auth,
    data:{...turn, action:"append", therapyId}}, app, {openAiTransport:transport});
  try {
    await deny(invoke(content("nonexistent-draft", 0, "openai-denied-001")));
    await consent("grant", 0);
    const row = await open("openai-start-001");
    const first = content(row.draftId, 0, "openai-turn-001", "Hoy me sentí tranquilo.");
    await assert.rejects(invoke(first), {code:"failed-precondition"});
    assert.equal(calls, 0);
    const balance = await grantSession(app, therapyId, "openai-session");
    await assert.rejects(invoke(first, {...adapter, policy:{...policy, source:""}}));
    assert.equal((await db.collection("lumis_usage_qa").get()).size, 0);
    await balance.update({remainingBudgetMicros:1});
    await assert.rejects(invoke(first), {code:"resource-exhausted"});
    assert.equal(calls, 0);
    await balance.update({remainingBudgetMicros:2_000_000});
    const results = await Promise.all([invoke(first), invoke(first)]);
    assert.equal(calls, 1);
    assert.ok(results.some((result) => result.state === "saved"));
    assert.equal((await invoke(first)).state, "saved");
    assert.equal(calls, 1);
    const [settled] = (await db.collection("lumis_usage_qa").get()).docs;
    assert.equal(settled.get("actualMicros"), 41);
    assert.equal(settled.get("chargedMicros"), 41);
    assert.equal(settled.get("receipt"), "resp_synthetic");
    assert.equal((await balance.get()).get("remainingBudgetMicros"),1_999_959);
    fail = true;
    const second = content(row.draftId, 1, "openai-turn-002");
    assert.deepEqual(await invoke(second), {state:"discarded"});
    assert.deepEqual(await invoke(second), {state:"discarded"});
    assert.equal(calls, 2);
    const waiting = (await db.collection("lumis_usage_qa").get()).docs
      .find((doc) => doc.get("status") === "in_flight");
    assert.ok(waiting.get("heldMicros") > 0);
    await recoverDueLumisUsage(app, waiting.get("recoveryAtMs"));
    assert.equal((await waiting.ref.get()).get("status"), "billing_unknown");
    assert.ok((await balance.get()).get("heldBudgetMicros") > 0);
    const noUsage = {...adapter, async fetch() {
      calls++;
      return {ok:true, json:async () => ({model:policy.model, id:"resp_missing"})};
    }};
    assert.deepEqual(await invoke(content(row.draftId, 1, "openai-turn-003"), noUsage),
        {state:"discarded"});
    assert.equal((await balance.get()).get("remainingBudgetMicros"),1_999_959);
    const support = await draft("append", content(row.draftId, 1, "openai-crisis-001", crisisText));
    assert.ok(["saved","support"].includes(support.state));
    assert.equal(calls, 3);
    assert.equal((await db.doc(`therapy_lumis_qa/${therapyId}/crisis/${row.draftId}`).get())
        .get("configuration.lumis"), 50);
  } finally {await adminApps.deleteApp(app);}
});

test("OpenAI QA stops generation when consent is revoked during counting", {
  skip: !enabled || process.env.ENABLE_AI_OPENAI_TRANSPORT_28_QA !== "true",
}, async () => {
  const app = await seedPrivacy17({currentShared:false});
  const db = adminFirestore.getFirestore(app);
  const {auth} = await credentials(app, "B");
  let countCalls = 0, generationCalls = 0;
  try {
    await consent("grant", 0);
    const row = await open("counter-revoke-start");
    await grantSession(app, therapyId, "counter-revoke-session");
    const policy = {status:"approved", provider:"openai", version:"qa",
      model:"synthetic-model", allowedModels:["synthetic-model"],
      source:"https://example.test/rates", fxSource:"qa", taxReference:"qa",
      validFromMs:Date.now()-1000, validUntilMs:Date.now()+120000,
      fxMicroPenPerUsd:4_000_000, taxPpm:180_000,
      inputNanoUsd:100, cachedInputNanoUsd:10, outputNanoUsd:500,
      countCostStatus:"approved_fixed", countCostPenMicros:1,
      countCostReference:"synthetic"};
    const transport = {policy, async fetch(url) {
      if (!url.endsWith("/input_tokens")) {
        generationCalls++; throw new Error("Must not generate");
      }
      countCalls++;
      await consent("revoke", 1);
      return {ok:true, json:async () => ({input_tokens:40})};
    }};
    const result = await manageAiDraft28({auth, data:{
      ...content(row.draftId, 0, "counter-revoke-turn"), action:"append", therapyId,
    }}, app, {openAiTransport:transport});
    assert.deepEqual(result, {state:"discarded"});
    assert.equal(countCalls, 1);
    assert.equal(generationCalls, 0);
    const [operation] = (await db.collection("lumis_usage_qa").get()).docs;
    assert.equal(operation.get("status"), "in_flight");
    assert.ok(operation.get("heldMicros") > 0);
  } finally {await adminApps.deleteApp(app);}
});
