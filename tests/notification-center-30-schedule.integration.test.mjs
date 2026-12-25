import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { accounts, seedFollowup } from "./helpers/followup-fixtures.mjs";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";
import { httpCall } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { enqueueNotification30QA, runNotificationSchedule30QA } =
  require("../functions/src/notifications/inbox30");
const enabled = process.env.ENABLE_NOTIFICATION_CENTER_30_SCHEDULE_QA === "true";
const base = 1700000000000;
const minute = 60_000;

test("periodic runner paginates and survives concurrent, retried and late passes", { skip: !enabled }, async () => {
  const app = await seedFollowup();
  const db = adminFirestore.getFirestore(app);
  const queue = db.collection("notification_center_30_schedule_qa");
  const pass = (nowMs, extra = {}) => runNotificationSchedule30QA(app, { clock: () => nowMs, ...extra });
  const create = async (eventId, mode, nowMs) => {
    const recipientUid = accounts[mode === "patient" ? "B" : "A"].uid;
    const input = { eventId, recipientUid, mode, priority: "urgent", therapyId: "b-active" };
    const { id } = await enqueueNotification30QA(app, input, nowMs);
    const notice = db.doc(`notification_center_qa/${recipientUid}/roles/${mode}/items/${id}`);
    const snapshot = await notice.get();
    return {
      id, notice, input, operations: db.doc("notification_center_30_operations_qa/" + snapshot.get("operationsReference")),
      mail: notice.collection("email_outbox").doc("urgent"),
      captures: notice.collection("email_captures"),
    };
  };
  try {
    const psych = await create("schedule-psych", "psychologist", base);
    const patient = await create("schedule-patient", "patient", base + 1_000);
    assert.equal((await queue.get()).size, 3);
    assert.deepEqual(await enqueueNotification30QA(app, psych.input, base), { id: psych.id, created: false });
    assert.deepEqual(await pass(base - 1), { hasMore: false, outcomes: {} });
    await assert.rejects(pass(base, { limit: 26 }), TypeError);
    assert.deepEqual(await pass(base + 1_000, { limit: 1, simulateFailure: true }),
      { hasMore: true, outcomes: { retryable: 1 } });
    assert.equal((await psych.mail.get()).get("attempts"), 1);
    assert.equal((await psych.operations.get()).get("deliveryState"), "retryable");
    assert.deepEqual(await pass(base + 1_000, { limit: 1 }), { hasMore: false, outcomes: { captured: 1 } });
    assert.equal((await patient.captures.get()).size, 1);
    assert.deepEqual(await pass(base + 1_000), { hasMore: false, outcomes: {} });
    assert.equal((await psych.captures.get()).size, 0);

    const simultaneous = await Promise.all([pass(base + 2 * minute), pass(base + 2 * minute)]);
    assert.equal(simultaneous.reduce((n, result) => n + (result.outcomes.captured ?? 0), 0), 1);
    assert.equal((await psych.mail.get()).get("attempts"), 2);
    assert.equal((await psych.captures.get()).size, 1);

    const failed = await create("schedule-transition-failure", "patient", base + 3 * minute);
    const savedProjection = (await failed.operations.get()).data();
    await failed.operations.delete();
    assert.equal((await pass(base + 3 * minute)).outcomes.infrastructure_error, 1);
    assert.equal((await failed.mail.get()).get("status"), "pending");
    assert.equal((await failed.captures.get()).size, 0);
    await failed.operations.set(savedProjection);
    assert.deepEqual(await pass(base + 3 * minute), { hasMore: false, outcomes: {} });
    assert.equal((await pass(base + 4 * minute)).outcomes.captured, 1);
    assert.equal((await failed.operations.get()).get("deliveryState"), "captured");

    await httpCall("A", "markNotificationCenter30Read", { mode: "psychologist", id: psych.id });
    const veryLate = base + 12 * 60 * minute;
    const missed = await create("schedule-no-burst", "psychologist", base + 4 * minute);
    const catchUp = await pass(veryLate);
    assert.deepEqual(catchUp.outcomes, { captured: 2, not_due: 1 });
    assert.equal((await missed.captures.get()).size, 1);
    assert.equal((await psych.captures.get()).size, 2);
    assert.deepEqual(await pass(veryLate), { hasMore: false, outcomes: {} });
    assert.equal((await pass(veryLate + minute)).outcomes.captured, 1);
    assert.equal((await missed.captures.get()).size, 2);
    assert.equal((await missed.operations.get()).get("nextReminderAtMs"), veryLate + 46 * minute);

    await httpCall("A", "confirmNotificationCenter30Review", { mode: "psychologist", id: psych.id });
    await db.doc(`privacy_17_patients/${accounts.B.uid}/blocked/therapist-a`).set({ blocked: true });
    const afterStop = await pass(veryLate + 46 * minute);
    assert.deepEqual(afterStop.outcomes, { stopped: 2 });
    assert.equal((await psych.operations.get()).get("reminderStopReason"), "already_reviewed");
    assert.equal((await missed.operations.get()).get("reminderStopReason"), "authorization_changed");

    await db.doc(`privacy_17_patients/${accounts.B.uid}/blocked/therapist-a`).delete();
    const exhausted = await create("schedule-exhausted", "patient", veryLate + 47 * minute);
    for (const [index, outcome] of ["retryable", "retryable", "failed"].entries()) {
      const result = await pass(veryLate + (47 + index) * minute, { simulateFailure: true });
      assert.deepEqual(result.outcomes, { [outcome]: 1 });
    }
    const broken = await create("schedule-quarantine", "patient", veryLate + 50 * minute);
    await broken.operations.delete();
    for (let i = 0; i < 3; i++) {
      assert.equal((await pass(veryLate + (50 + i) * minute)).outcomes.infrastructure_error, 1);
    }
    const [quarantine] = (await queue.get()).docs;
    assert.equal(quarantine.get("quarantined"), true);
    assert.equal(quarantine.get("infrastructureErrors"), 3);
    assert.deepEqual(await pass(veryLate + 60 * minute), { hasMore: false, outcomes: {} });
    assert.equal((await exhausted.captures.get()).size, 0);
    assert.equal((await broken.captures.get()).size, 0);
  } finally {
    await adminApps.deleteApp(app);
  }
});

test("periodic runner is closed with its flag off", { skip: enabled }, async () => {
  const app = await seedFollowup();
  try {
    await enqueueNotification30QA(app, {
      eventId: "schedule-flag-off", recipientUid: accounts.A.uid, mode: "psychologist",
      priority: "urgent", therapyId: "b-active",
    }, base);
    await assert.rejects(runNotificationSchedule30QA(app), { code: "failed-precondition" });
    const db = adminFirestore.getFirestore(app);
    assert.equal((await db.collection("notification_center_30_schedule_qa").get()).empty, true);
  } finally {
    await adminApps.deleteApp(app);
  }
});
