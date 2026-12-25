import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { accounts, password, projectId, seedFollowup } from "./helpers/followup-fixtures.mjs";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { enqueueNotification30QA, localInbox30Enabled } =
  require("../functions/src/notifications/inbox30");

const enabled = process.env.ENABLE_NOTIFICATION_CENTER_30_QA === "true";

test("QA notification inbox: ordering, pagination, permissions and one-way read state", { skip: !enabled }, async () => {
  assert.equal(projectId, "demo-lurems-followup");
  assert.equal(localInbox30Enabled(), true);
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const list = (who, mode, data = {}) => httpCall(who, "listNotificationCenter30", { mode, ...data });
  const mark = (who, mode, id, data = {}) => httpCall(who, "markNotificationCenter30Read", { mode, id, ...data });
  const emit = (eventId, priority, who = "B", mode = "patient", nowMs = 1700000000000) =>
    enqueueNotification30QA(app, { eventId, priority, recipientUid: accounts[who].uid, mode }, nowMs);
  try {
    const urgent = await Promise.all([emit("urgent", "urgent"), emit("urgent", "urgent")]);
    assert.equal(urgent[0].id, urgent[1].id);
    assert.equal(urgent.filter(({ created }) => created).length, 1);
    await assert.rejects(emit("urgent", "general"), /Conflicting/);
    await assert.rejects(emit("invalid-role", "urgent", "B", "psychologist"), { code: "permission-denied" });
    await assert.rejects(enqueueNotification30QA(app, {
      eventId: "injected", recipientUid: accounts.B.uid, mode: "patient", priority: "urgent",
      actionPath: "//external.invalid",
    }), /Invalid/);
    const older = await emit("important-old", "important", "B", "patient", 1700000001000);
    const newer = await emit("important-new", "important", "B", "patient", 1700000002000);
    for (let index = 0; index < 25; index++) {
      await emit("general-" + index, "general", "B", "patient", 1700000010000 + index);
    }

    const first = await list("B", "patient");
    assert.equal(first.unreadCount, 28);
    assert.equal(first.items.length, 25);
    assert.deepEqual(first.items.slice(0, 3).map(({ id }) => id), [urgent[0].id, newer.id, older.id]);
    assert.equal(first.items[0].actionPath, "/sesiones");
    assert.equal(first.items[0].requiresReview, true);
    const second = await list("B", "patient", { cursor: first.nextCursor });
    assert.equal(second.nextCursor, null);
    assert.equal(second.items.length, 3);
    assert.equal(new Set([...first.items, ...second.items].map(item => item.id)).size, 28);
    assert.equal(second.items[0].actionPath, "/configuracion");
    const general = await list("B", "patient", { priority: "general" });
    assert.equal(general.items.length, 25);
    assert.ok(general.items.every(item => item.priority === "general"));
    assert.equal(general.unreadCount, 28);
    assert.equal(general.nextCursor, null);
    const important = await list("B", "patient", { priority: "important" });
    assert.deepEqual(important.items.map(item => item.id), [newer.id, older.id]);
    await assert.rejects(list("B", "patient", { priority: "urgent", cursor: first.nextCursor }),
      { code: "invalid-argument" });

    const psych = await emit("psych", "urgent", "A", "psychologist");
    const personal = await emit("personal", "general", "A");
    assert.deepEqual((await list("A", "patient")).items.map(({ id }) => id), [personal.id]);
    const professional = (await list("A", "psychologist")).items;
    assert.equal(professional[0].id, psych.id);
    assert.equal(professional[0].actionPath, "/psicologo/sesiones");
    assert.deepEqual(await list("C", "patient"), { items: [], unreadCount: 0, nextCursor: null });
    await assert.rejects(list("C", "psychologist"), { code: "permission-denied" });
    await assert.rejects(list("B", "patient", { recipientUid: accounts.C.uid }), { code: "invalid-argument" });
    await assert.rejects(list("B", "patient", { cursor: "bad" }), { code: "invalid-argument" });
    await assert.rejects(mark("C", "patient", urgent[0].id), { code: "permission-denied" });
    await assert.rejects(mark("A", "patient", psych.id), { code: "permission-denied" });
    await assert.rejects(mark("B", "patient", urgent[0].id, { reviewedAtMs: 1 }), { code: "invalid-argument" });
    const [marked, retry] = await Promise.all([mark("B", "patient", urgent[0].id), mark("B", "patient", urgent[0].id)]);
    assert.deepEqual(marked, retry);
    const after = await list("B", "patient");
    assert.equal(after.unreadCount, 27);
    assert.equal(after.items[0].readAtMs, marked.readAtMs);
    assert.equal(after.items[0].reviewedAtMs, null);
    assert.equal(after.items[0].requiresReview, true);
    assert.equal((await emit("urgent", "urgent")).created, false);
    assert.equal((await list("B", "patient")).unreadCount, 27);

    await db.doc("users/" + accounts.A.uid).update({ roles: ["patient"] });
    await assert.rejects(list("A", "psychologist"), { code: "permission-denied" });
    assert.equal((await list("A", "patient")).unreadCount, 1);
    await db.doc("privacy_17_patients/" + accounts.B.uid).set({ status: "suspended" });
    await assert.rejects(list("B", "patient"), { code: "permission-denied" });

    const login = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: accounts.B.uid + "@example.test", password, returnSecureToken: true }),
    });
    assert.equal(login.status, 200);
    const { idToken } = await login.json();
    const direct = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/notification_center_qa/${accounts.B.uid}/roles/patient/items/${urgent[0].id}`;
    const headers = { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
    assert.equal((await fetch(direct, { headers })).status, 403);
    assert.equal((await fetch(direct, { method: "PATCH", headers, body: "{}" })).status, 403);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("flag off closes both callables and the internal generator", { skip: enabled }, async () => {
  const app = await seedFollowup();
  try {
    await assert.rejects(httpCall("B", "listNotificationCenter30", { mode: "patient" }),
      { code: "failed-precondition" });
    await assert.rejects(httpCall("B", "markNotificationCenter30Read", { mode: "patient", id: "a".repeat(64) }),
      { code: "failed-precondition" });
    await assert.rejects(httpCall("A", "confirmNotificationCenter30Review", { mode: "psychologist", id: "a".repeat(64) }),
      { code: "failed-precondition" });
    await assert.rejects(enqueueNotification30QA(app, {
      eventId: "disabled", recipientUid: accounts.B.uid, mode: "patient", priority: "urgent",
    }), { code: "failed-precondition" });
    const db = adminFirestore.getFirestore(app);
    const items = await db.collection("notification_center_qa/patient-b/roles/patient/items").get();
    assert.equal(items.empty, true);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("only the assigned psychologist can confirm a scoped urgent review", { skip: !enabled }, async () => {
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const functionName = "confirmNotificationCenter30Review";
  const confirm = (who, id, mode = "psychologist", extras = {}) =>
    httpCall(who, functionName, { id, mode, ...extras });
  const emit = (eventId, extras = {}) => enqueueNotification30QA(app, {
    eventId, recipientUid: accounts.A.uid, mode: "psychologist", priority: "urgent",
    therapyId: "b-active", ...extras,
  });
  try {
    const { id } = await emit("urgent-scoped");
    const unscoped = await enqueueNotification30QA(app, {
      eventId: "urgent-unscoped", recipientUid: accounts.A.uid, mode: "psychologist", priority: "urgent",
    });
    await assert.rejects(emit("urgent-scoped", { therapyId: "b-old" }), /Conflicting/);
    await assert.rejects(emit("cross-therapy", { recipientUid: accounts.D.uid }), { code: "permission-denied" });
    await assert.rejects(emit("not-urgent", { priority: "important" }), /Invalid/);
    await assert.rejects(confirm("A", id, "patient"), { code: "permission-denied" });
    await assert.rejects(confirm("B", id), { code: "permission-denied" });
    await assert.rejects(confirm("D", id), { code: "permission-denied" });
    await assert.rejects(confirm("A", unscoped.id), { code: "permission-denied" });
    await assert.rejects(confirm("A", id, "psychologist", { therapyId: "b-active" }), { code: "invalid-argument" });

    const ref = db.doc(`notification_center_qa/${accounts.A.uid}/roles/psychologist/items/${id}`);
    const [first, retry] = await Promise.all([confirm("A", id), confirm("A", id)]);
    assert.ok(first.reviewedAtMs >= Date.now() - 30000 && first.reviewedAtMs <= Date.now());
    assert.deepEqual(first, retry);
    assert.deepEqual(await confirm("A", id), first);
    const review = (await ref.get()).data();
    assert.deepEqual(review.reviewedBy, { uid: accounts.A.uid, mode: "psychologist", therapistId: "therapist-a" });
    assert.equal(review.readAt, null);
    assert.equal(Object.hasOwn(review, "deliveredAt"), false);
    assert.equal((await emit("urgent-scoped")).created, false);
    await httpCall("A", "markNotificationCenter30Read", { id, mode: "psychologist" });
    const page = await httpCall("A", "listNotificationCenter30", { mode: "psychologist" });
    const notice = page.items.find(item => item.id === id);
    assert.equal(notice.reviewedAtMs, first.reviewedAtMs);
    assert.equal(notice.canConfirmReview, false);
    assert.equal(Object.hasOwn(notice, "reviewScope"), false);
    assert.equal(Object.hasOwn(notice, "reviewedBy"), false);
    assert.ok(notice.readAtMs);

    const pending = await emit("therapy-transfer");
    const profile = db.doc("privacy_17_professionals/therapist-a");
    await profile.set({ status: "closed" });
    await assert.rejects(confirm("A", pending.id), { code: "permission-denied" });
    await profile.delete();
    await db.doc("terapias/b-active").update({ terapeutaId: "therapist-d" });
    await assert.rejects(confirm("A", pending.id), { code: "permission-denied" });
    await assert.rejects(confirm("A", id), { code: "permission-denied" });
    assert.equal((await ref.get()).data().reviewedAt.toMillis(), first.reviewedAtMs);
    const pendingRow = await ref.parent.doc(pending.id).get();
    assert.equal(pendingRow.get("reviewedAt"), undefined);
  } finally {
    await adminApps.deleteApp(app);
  }
});
