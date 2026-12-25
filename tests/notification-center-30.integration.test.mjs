import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { accounts, password, projectId, seedFollowup } from "./helpers/followup-fixtures.mjs";
import { adminApps, adminAuth, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { enqueueNotification30QA, localInbox30Enabled, captureUrgentEmail30QA, tickUrgentReminder30QA } =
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

test("inbox flag off closes all callables and both internal operations", { skip: enabled }, async () => {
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
    await assert.rejects(captureUrgentEmail30QA(app, {
      recipientUid: accounts.B.uid, mode: "patient", id: "a".repeat(64),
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

const emailEnabled = process.env.ENABLE_NOTIFICATION_CENTER_30_URGENT_EMAIL_QA === "true";

test("urgent demo outbox captures safe templates and rechecks the live assignment", { skip: !enabled || !emailEnabled }, async () => {
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const emit = (eventId, who = "B", mode = "patient", extra = {}) =>
    enqueueNotification30QA(app, {
      eventId, recipientUid: accounts[who].uid, mode,
      priority: "urgent", therapyId: "b-active", ...extra,
    }, 1700000000000);
  const capture = (id, who = "B", mode = "patient", options) =>
    captureUrgentEmail30QA(app, { id, recipientUid: accounts[who].uid, mode }, options);
  const record = (id, name, who = "B", mode = "patient") =>
    db.doc(`notification_center_qa/${accounts[who].uid}/roles/${mode}/items/${id}/${name}/urgent`).get();
  try {
    const cohort = await Promise.all([emit("shared-event"), emit("shared-event")]);
    const [{ id }] = cohort;
    assert.equal(cohort.filter(item => item.created).length, 1);
    await assert.rejects(emit("wrong-patient", "C"), { code: "permission-denied" });
    await assert.rejects(emit("wrong-professional", "D", "psychologist"), { code: "permission-denied" });
    await assert.rejects(emit("different-therapy", "B", "patient", { therapyId: "a-personal" }), { code: "permission-denied" });
    await assert.rejects(emit("injected-template", "B", "patient", { body: "not accepted" }), /Invalid/);
    assert.deepEqual(await capture(id, "C"), { status: "not_queued" });
    assert.deepEqual(await capture(id, "A", "patient"), { status: "not_queued" });
    assert.equal((await record(id, "email_outbox")).get("status"), "pending");
    assert.deepEqual(await capture(id, "B", "patient", { simulateFailure: true }), { status: "retryable" });
    assert.equal((await record(id, "email_captures")).exists, false);
    await httpCall("B", "markNotificationCenter30Read", { mode: "patient", id });
    const results = await Promise.all([capture(id), capture(id)]);
    assert.deepEqual(results, [{ status: "captured" }, { status: "captured" }]);
    assert.equal((await record(id, "email_outbox")).get("attempts"), 2);
    const message = (await record(id, "email_captures")).data();
    assert.deepEqual(Object.keys(message).sort(), ["body", "link", "occurredAt", "reference", "subject"]);
    assert.equal(message.subject, "Tienes un aviso urgente");
    assert.equal(message.occurredAt.toMillis(), 1700000000000);
    assert.match(message.reference, /^[a-f0-9-]{36}$/);
    assert.equal(message.link, "http://127.0.0.1:5178/sesiones");
    const view = await httpCall("B", "listNotificationCenter30", { mode: "patient" });
    assert.equal(view.items[0].readAtMs > 0, true);
    assert.equal(view.items[0].reviewedAtMs, null);
    assert.equal(JSON.stringify(view).includes(message.reference), false);
    const { id: otherProfile } = await emit("shared-event", "A", "psychologist");
    assert.deepEqual(await capture(otherProfile, "A", "psychologist"), { status: "captured" });
    const professional = (await record(otherProfile, "email_captures", "A", "psychologist")).data();
    assert.notEqual(professional.reference, message.reference);
    assert.equal(professional.link, "http://127.0.0.1:5178/psicologo/sesiones");

    for (const priority of ["important", "general", "urgent"]) {
      const item = await emit(priority, "B", "patient", { priority, therapyId: undefined });
      assert.deepEqual(await capture(item.id), { status: "not_queued" });
    }
    const exhausted = await emit("exhausted");
    for (const status of ["retryable", "retryable", "failed"]) {
      assert.deepEqual(await capture(exhausted.id, "B", "patient", { simulateFailure: true }), { status });
    }
    assert.deepEqual(await capture(exhausted.id), { status: "failed" });
    assert.equal((await record(exhausted.id, "email_captures")).exists, false);

    const reviewed = await emit("reviewed", "A", "psychologist");
    await httpCall("A", "confirmNotificationCenter30Review", { mode: "psychologist", id: reviewed.id });
    assert.deepEqual(await capture(reviewed.id, "A", "psychologist"), { status: "suppressed" });
    assert.equal((await record(reviewed.id, "email_outbox", "A", "psychologist")).get("suppression"), "already_reviewed");
    assert.equal((await record(reviewed.id, "email_captures", "A", "psychologist")).exists, false);

    const blocked = await emit("blocked");
    await db.doc(`privacy_17_patients/${accounts.B.uid}/blocked/therapist-a`).set({ blocked: true });
    assert.deepEqual(await capture(blocked.id), { status: "suppressed" });
    await db.doc(`privacy_17_patients/${accounts.B.uid}/blocked/therapist-a`).set({ blocked: false });
    assert.deepEqual(await capture(blocked.id), { status: "suppressed" });

    const moved = await emit("moved");
    const suspended = await emit("suspended", "A", "psychologist");
    await db.doc("terapias/b-active").update({ terapeutaId: "therapist-d" });
    assert.deepEqual(await capture(moved.id), { status: "suppressed" });
    await db.doc("terapias/b-active").update({ terapeutaId: "therapist-a" });
    await db.doc(`privacy_17_patients/${accounts.B.uid}`).set({ status: "suspended" });
    assert.deepEqual(await capture(suspended.id, "A", "psychologist"), { status: "suppressed" });

    const login = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: accounts.B.uid + "@example.test", password, returnSecureToken: true }),
    });
    assert.equal(login.status, 200);
    const { idToken } = await login.json();
    for (const name of ["email_outbox", "email_captures"]) {
      const direct = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/notification_center_qa/${accounts.B.uid}/roles/patient/items/${id}/${name}/urgent`;
      const headers = { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
      assert.equal((await fetch(direct, { headers })).status, 403);
      assert.equal((await fetch(direct, { method: "PATCH", headers, body: "{}" })).status, 403);
    }
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("email flag off keeps the scoped inbox working and blocks capture", { skip: !enabled || emailEnabled }, async () => {
  const app = await seedFollowup();
  try {
    const { id } = await enqueueNotification30QA(app, {
      eventId: "web-only-scoped", recipientUid: accounts.B.uid, mode: "patient",
      priority: "urgent", therapyId: "b-active",
    });
    const inbox = await httpCall("B", "listNotificationCenter30", { mode: "patient" });
    assert.equal(inbox.items[0].id, id);
    const db = adminFirestore.getFirestore(app);
    assert.equal((await db.doc(`notification_center_qa/${accounts.B.uid}/roles/patient/items/${id}/email_outbox/urgent`).get()).exists, false);
    await assert.rejects(captureUrgentEmail30QA(app, {
      recipientUid: accounts.B.uid, mode: "patient", id,
    }), { code: "failed-precondition" });
  } finally {
    await adminApps.deleteApp(app);
  }
});

const remindersEnabled = process.env.ENABLE_NOTIFICATION_CENTER_30_REMINDERS_QA === "true";
const minute = 60_000;
const alertAt = 1700000000000;

test("urgent reminder clock, replay, policy snapshots and live authorization", { skip: !enabled || !emailEnabled || !remindersEnabled }, async () => {
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const policy = db.doc("runtime_controls/notification_center_30_reminders");
  const emit = (eventId, mode = "psychologist", recipient = mode === "psychologist" ? "A" : "B") =>
    enqueueNotification30QA(app, {
      eventId, recipientUid: accounts[recipient].uid, mode,
      priority: "urgent", therapyId: "b-active",
    }, alertAt);
  const tick = (id, minutes, opts = {}, who = "A", mode = "psychologist") =>
    tickUrgentReminder30QA(app, { id, recipientUid: accounts[who].uid, mode }, {
      clock: () => alertAt + minutes * minute, ...opts,
    });
  const notice = id => db.doc(`notification_center_qa/${accounts.A.uid}/roles/psychologist/items/${id}`);
  const state = id => notice(id).collection("reminder_state").doc("urgent").get();
  const captures = id => notice(id).collection("email_captures").get();
  const audit = (id, seq) => notice(id).collection("email_outbox").doc(`reminder-${seq}`).get();
  const review = id => httpCall("A", "confirmNotificationCenter30Review", { mode: "psychologist", id });
  try {
    const { id } = await emit("cadence");
    assert.deepEqual(await tick(id, 15 - 1 / minute), { status: "not_due" });
    assert.equal((await state(id)).get("policy.version"), "default-v1");
    await httpCall("A", "markNotificationCenter30Read", { mode: "psychologist", id });
    await assert.rejects(tick(id, 15, {}, "B", "patient"), { code: "permission-denied" });
    assert.deepEqual(await tick(id, 15, {}, "D"), { status: "not_queued" });
    const first = await Promise.all([tick(id, 15), tick(id, 15), tick(id, 15)]);
    assert.equal(first.filter(x => x.status === "captured").length, 1);
    assert.equal((await captures(id)).size, 1);
    assert.equal((await audit(id, 1)).get("scheduledForMs"), alertAt + 15 * minute);
    assert.equal((await audit(id, 1)).get("updatedAt") instanceof adminFirestore.Timestamp, true);
    assert.deepEqual(await tick(id, 59), { status: "not_due" });
    assert.deepEqual(await tick(id, 60), { status: "captured" });
    assert.deepEqual(await tick(id, 299), { status: "not_due" });
    assert.deepEqual(await tick(id, 1200), { status: "captured" });
    assert.deepEqual(await tick(id, 1200), { status: "not_due" });
    assert.equal((await state(id)).get("dueAtMs"), alertAt + 1440 * minute);
    assert.equal((await captures(id)).size, 3);

    const late = (await emit("first-late")).id;
    assert.deepEqual(await tick(late, 120), { status: "captured" });
    assert.deepEqual(await tick(late, 120), { status: "not_due" });
    assert.equal((await state(late)).get("dueAtMs"), alertAt + 165 * minute);

    await policy.set({ version: "v2" });
    const next = (await emit("new-policy")).id;
    await assert.rejects(tick(next, 10), { code: "failed-precondition" });
    assert.equal((await state(next)).exists, false);
    const v2 = { version: "v2", firstMinutes: 10, secondMinutes: 40, repeatMinutes: 180 };
    const v2Ref = policy.collection("versions").doc("v2");
    await v2Ref.set({ ...v2, secondMinutes: 9 });
    await assert.rejects(tick(next, 10), { code: "failed-precondition" });
    assert.equal((await captures(next)).empty, true);
    await v2Ref.set(v2);
    assert.deepEqual(await tick(next, 9), { status: "not_due" });
    assert.equal((await state(next)).get("policy.version"), "v2");
    await policy.set({ version: "v3" });
    await policy.collection("versions").doc("v3").set({ ...v2, version: "v3", firstMinutes: 20 });
    assert.deepEqual(await tick(next, 10, { simulateFailure: true }), { status: "retryable" });
    assert.deepEqual(await tick(next, 10, { simulateFailure: true }), { status: "not_due" });
    assert.deepEqual(await tick(next, 11), { status: "captured" });
    assert.equal((await audit(next, 1)).get("attempts"), 2);
    assert.equal((await audit(next, 1)).get("policyVersion"), "v2");
    assert.equal((await state(next)).get("dueAtMs"), alertAt + 41 * minute);
    assert.equal((await state(id)).get("policy.version"), "default-v1");

    const cancelled = (await emit("reviewed-retry")).id;
    assert.deepEqual(await tick(cancelled, 20, { simulateFailure: true }), { status: "retryable" });
    await review(cancelled);
    assert.deepEqual(await tick(cancelled, 21), { status: "stopped" });
    assert.equal((await audit(cancelled, 1)).get("status"), "suppressed");
    assert.equal((await state(cancelled)).get("suppression"), "already_reviewed");
    assert.equal((await captures(cancelled)).empty, true);

    const racing = (await emit("concurrent")).id;
    await Promise.all([review(racing), tick(racing, 20), tick(racing, 20)]);
    assert.deepEqual(await tick(racing, 240), { status: "stopped" });
    assert.ok((await captures(racing)).size <= 1);
    const blocked = (await emit("blocked-reminder")).id;
    await db.doc(`privacy_17_patients/${accounts.B.uid}/blocked/therapist-a`).set({ blocked: true });
    assert.deepEqual(await tick(blocked, 20), { status: "stopped" });
    assert.equal((await state(blocked)).get("suppression"), "authorization_changed");
    await db.doc(`privacy_17_patients/${accounts.B.uid}/blocked/therapist-a`).delete();
    assert.deepEqual(await tick(blocked, 21), { status: "stopped" });
    const moved = (await emit("moved-reminder")).id;
    await db.doc("terapias/b-active").update({ terapeutaId: "therapist-d" });
    assert.deepEqual(await tick(moved, 20), { status: "stopped" });
    assert.equal((await captures(moved)).empty, true);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("reminder flag off leaves the urgent email capture available", { skip: !enabled || !emailEnabled || remindersEnabled }, async () => {
  const app = await seedFollowup();
  try {
    const { id } = await enqueueNotification30QA(app, {
      eventId: "reminder-off", recipientUid: accounts.A.uid, mode: "psychologist",
      priority: "urgent", therapyId: "b-active",
    }, alertAt);
    const subject = { id, recipientUid: accounts.A.uid, mode: "psychologist" };
    await assert.rejects(tickUrgentReminder30QA(app, subject), { code: "failed-precondition" });
    const db = adminFirestore.getFirestore(app);
    assert.equal((await db.doc(`notification_center_qa/${accounts.A.uid}/roles/psychologist/items/${id}/reminder_state/urgent`).get()).exists, false);
    assert.deepEqual(await captureUrgentEmail30QA(app, subject), { status: "captured" });
  } finally {
    await adminApps.deleteApp(app);
  }
});

const operationsEnabled = process.env.ENABLE_NOTIFICATION_CENTER_30_OPERATIONS_QA === "true";

test("server projection carries only operational metadata through QA delivery and review", { skip: !enabled || !emailEnabled || !remindersEnabled || !operationsEnabled }, async () => {
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const collection = db.collection("notification_center_30_operations_qa");
  const emit = (eventId, who = "A", mode = "psychologist", extra = {}) =>
    enqueueNotification30QA(app, {
      eventId, recipientUid: accounts[who].uid, mode, priority: "urgent", therapyId: "b-active", ...extra,
    }, alertAt);
  const lookup = async (id, who = "A", mode = "psychologist") => {
    const notice = await db.doc(`notification_center_qa/${accounts[who].uid}/roles/${mode}/items/${id}`).get();
    return collection.doc(notice.get("operationsReference")).get();
  };
  const target = id => ({ id, recipientUid: accounts.A.uid, mode: "psychologist" });
  const tick = (id, minutes, simulateFailure = false) =>
    tickUrgentReminder30QA(app, target(id), { clock: () => alertAt + minutes * minute, simulateFailure });
  try {
    const ids = await Promise.all([emit("projection-one"), emit("projection-one")]);
    assert.equal(ids.filter(item => item.created).length, 1);
    const [{ id }] = ids;
    const initial = await lookup(id);
    assert.match(initial.id, /^[a-f0-9-]{36}$/);
    assert.notEqual(initial.id, id);
    assert.deepEqual(Object.keys(initial.data()).sort(), [
      "createdAt", "deliveryState", "deliveryUpdatedAt", "lastReminderCapturedAt",
      "lastReminderState", "nextReminderAtMs", "priority", "readAt", "recipientRole",
      "reminderState", "reminderStopReason", "remindersCaptured", "reviewState",
      "reviewedAt", "schemaVersion", "updatedAt",
    ].sort());
    assert.equal(initial.get("reviewState"), "pending");
    assert.equal(initial.get("deliveryState"), "pending");
    assert.equal(initial.get("createdAt").toMillis(), alertAt);
    assert.equal((await collection.get()).size, 1);

    const portal = await httpCall("A", "listNotificationCenter30", { mode: "psychologist" });
    assert.ok(!JSON.stringify(portal).includes(initial.id));
    const mark = await httpCall("A", "markNotificationCenter30Read", { mode: "psychologist", id });
    assert.equal((await lookup(id)).get("readAt").toMillis(), mark.readAtMs);
    assert.equal((await lookup(id)).get("reviewState"), "pending");
    await captureUrgentEmail30QA(app, target(id), { simulateFailure: true });
    assert.equal((await lookup(id)).get("deliveryState"), "retryable");
    await Promise.all([captureUrgentEmail30QA(app, target(id)), captureUrgentEmail30QA(app, target(id))]);
    const firstCapture = await lookup(id);
    assert.equal(firstCapture.get("deliveryState"), "captured");
    assert.ok(firstCapture.get("deliveryUpdatedAt").toMillis() >= alertAt);
    await Promise.all([tick(id, 15), tick(id, 15)]);
    const reminder = await lookup(id);
    assert.equal(reminder.get("remindersCaptured"), 1);
    assert.equal(reminder.get("lastReminderState"), "captured");
    assert.ok(reminder.get("lastReminderCapturedAt").toMillis() >= alertAt);
    assert.equal(reminder.get("nextReminderAtMs"), alertAt + 60 * minute);

    await db.doc(`users/${accounts.C.uid}`).update({ roles: ["admin"] });
    await adminAuth.getAuth(app).setCustomUserClaims(accounts.C.uid, { roles: ["admin"] });
    await assert.rejects(httpCall("C", "confirmNotificationCenter30Review", { mode: "psychologist", id }),
      { code: "permission-denied" });
    const review = await httpCall("A", "confirmNotificationCenter30Review", { mode: "psychologist", id });
    const reviewed = await lookup(id);
    assert.equal(reviewed.get("reviewedAt").toMillis(), review.reviewedAtMs);
    assert.equal(reviewed.get("reviewState"), "reviewed");
    assert.equal(reviewed.get("reminderState"), "stopped");
    assert.equal(reviewed.get("nextReminderAtMs"), null);
    assert.deepEqual(await tick(id, 60), { status: "stopped" });
    assert.equal((await lookup(id)).get("remindersCaptured"), 1);

    const patient = await emit("projection-patient", "B", "patient");
    assert.equal((await lookup(patient.id, "B", "patient")).get("recipientRole"), "patient");
    assert.equal((await lookup(patient.id, "B", "patient")).get("reviewState"), "not_applicable");
    const general = await emit("projection-web-only", "B", "patient", { priority: "general", therapyId: undefined });
    assert.equal((await lookup(general.id, "B", "patient")).get("deliveryState"), "web_only");
    const revoked = await emit("projection-revoked");
    assert.deepEqual(await tick(revoked.id, 15, true), { status: "retryable" });
    await db.doc(`privacy_17_patients/${accounts.B.uid}/blocked/therapist-a`).set({ blocked: true });
    await captureUrgentEmail30QA(app, target(revoked.id));
    assert.deepEqual(await tick(revoked.id, 16), { status: "stopped" });
    const stopped = await lookup(revoked.id);
    assert.equal(stopped.get("deliveryState"), "suppressed");
    assert.equal(stopped.get("lastReminderState"), "suppressed");
    assert.equal(stopped.get("reminderStopReason"), "authorization_changed");
    assert.equal(stopped.get("remindersCaptured"), 0);
    assert.equal(stopped.get("nextReminderAtMs"), null);
    assert.ok(!JSON.stringify(stopped.data()).includes("therapist-a"));

    for (const who of ["A", "B", "C"]) {
      const login = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: accounts[who].uid + "@example.test", password, returnSecureToken: true }),
      });
      assert.equal(login.status, 200);
      const { idToken } = await login.json();
      const path = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents/notification_center_30_operations_qa`;
      const headers = { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
      assert.equal((await fetch(path, { headers })).status, 403);
      assert.equal((await fetch(path + "/" + initial.id, { headers })).status, 403);
      assert.equal((await fetch(path + "/" + initial.id, { method: "PATCH", headers, body: "{}" })).status, 403);
    }
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("operations flag off leaves the inbox active without projecting new notices", { skip: !enabled || operationsEnabled }, async () => {
  const app = await seedFollowup();
  try {
    const { id } = await enqueueNotification30QA(app, {
      eventId: "operations-disabled", recipientUid: accounts.B.uid, mode: "patient", priority: "general",
    });
    await httpCall("B", "markNotificationCenter30Read", { mode: "patient", id });
    const db = adminFirestore.getFirestore(app);
    assert.equal((await db.collection("notification_center_30_operations_qa").get()).empty, true);
  } finally {
    await adminApps.deleteApp(app);
  }
});
