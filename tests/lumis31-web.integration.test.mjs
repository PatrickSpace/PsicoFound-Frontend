import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";
import { accounts, password, projectId } from "./helpers/followup-fixtures.mjs";
import { httpCall, seedPatient, seedSlots } from "./helpers/patient-http.mjs";

const require = createRequire(import.meta.url);
const { reserveLumisUsage, recoverLumisUsage, claimLumisUsage, settleLumisUsage } =
  require("../functions/src/lumis/usageLedger");
const { applySessionBudget, localLumisEnabled } = require("../functions/src/lumis/sessionBudget");
const therapyId = "b-active";

test("Web App observes the published policy only for new grants", async () => {
  assert.ok(localLumisEnabled());
  assert.equal(projectId, "demo-lurems-31");
  assert.equal(process.env.GCLOUD_PROJECT, projectId);
  const app = await seedPatient();
  try {
    const db = adminFirestore.getFirestore(app);
    await seedSlots(db);
    const pointer = db.doc("lumis_31_demo/current");
    const wallet = db.doc("reschedule_credit_demo_wallets/patient-b");
    const slot = db.doc("therapist_availability/review-ten");
    const ledger = db.doc(`therapy_lumis_qa/${therapyId}`);
    const permitted = (version, penMinor, extra = {}) => ({
      version, currency: "PEN", lumis: 100, penMinor, freeCrisisLumis: 50,
      actorUid: "synthetic-admin", priorVersion: version - 1, ...extra,
    });
    const publishFixture = async (version, document) => {
      const batch = db.batch();
      batch.set(pointer, { version });
      batch.set(pointer.collection("versions").doc(String(version)), document);
      await batch.commit();
    };
    const call = (method, data, who = "B") => httpCall(who, method, data);
    const fund = (version) => wallet.set({ currency: "PEN", availableMinor: 12000, heldMinor: 0, version });
    const booking = async (slotId, requestId) => {
      const quote = await call("getBookingQuote", { therapistId: "therapist-a", therapyId, availabilitySlotId: slotId });
      return { mode: "patient", terapeutaId: "therapist-a", terapiaId: therapyId,
        availabilitySlotId: slotId, requestId, shareSurveyHistoryConsent: true,
        quoteId: quote.quoteId, confirmCreditDemo: true, policyVersion: 999 };
    };
    await fund(1);
    const first = await booking("review-ten", "lumis31-first");
    const deny = async () => {
      await assert.rejects(call("reserveAppointment", first), { code: "failed-precondition" });
      assert.equal((await slot.get()).data().status, "available");
      assert.equal((await wallet.get()).data().availableMinor, 12000);
      assert.equal((await ledger.get()).exists, false);
    };
    await deny();
    await pointer.set({ version: 1 });
    await deny(); // Missing version document.
    for (const bad of [
      { version: 2 }, { currency: "USD" }, { lumis: 101 }, { freeCrisisLumis: 0 },
      { penMinor: 0 }, { penMinor: 201 }, { penMinor: 1.25 }, { penMinor: Number.MAX_SAFE_INTEGER },
    ]) {
      await publishFixture(1, permitted(1, 200, bad));
      await deny();
    }
    await publishFixture(1, permitted(1, 200));
    const [a, replay] = await Promise.all([
      call("reserveAppointment", first), call("reserveAppointment", first),
    ]);
    assert.equal(a.appointmentId, replay.appointmentId);
    const firstRef = ledger.collection("sessions").doc(a.appointmentId);
    const history = (await firstRef.get()).data();
    assert.deepEqual(history.configuration, {
      source: "admin31", version: 1, currency: "PEN", lumis: 100, budgetMicros: 2_000_000,
    });

    await publishFixture(2, permitted(2, 175));
    assert.equal((await call("reserveAppointment", first)).appointmentId, a.appointmentId);
    assert.deepEqual((await firstRef.get()).data(), history);
    assert.equal((await ledger.get()).data().configuration.version, 1);

    await call("changeAppointmentStatus", {
      appointmentId: a.appointmentId, status: "cancelada", mode: "patient", requestId: "lumis31-cancel",
    });
    const closed = (await firstRef.get()).data();
    const unrelated = db.doc("therapy_lumis_qa/a-personal");
    await unrelated.set({ untouched: true });
    await fund(3);
    const second = await booking("review-fourteen", "lumis31-second");
    const b = await call("reserveAppointment", second);
    const data = (await ledger.get()).data();
    assert.equal(data.sessionId, b.appointmentId);
    assert.deepEqual(data.configuration, {
      source: "admin31", version: 2, currency: "PEN", lumis: 100, budgetMicros: 1_750_000,
    });
    assert.deepEqual((await firstRef.get()).data(), closed);
    assert.deepEqual((await unrelated.get()).data(), { untouched: true });

    // Reconcile against the version that funded the grant, even with no current policy.
    await pointer.delete();
    assert.equal(await applySessionBudget(app, {
      therapyId, sessionId: b.appointmentId, kind: "confirmed", confirmationOrder: 2,
    }), "unchanged");
    const scope = { uid: accounts.B.uid, therapyId, sessionId: b.appointmentId, operationId: "lumis31-usage" };
    const held = await reserveLumisUsage(app, scope, { input: 175000, cachedInput: 0, output: 0, reasoning: 0 });
    assert.equal(held.status, "reserved");
    assert.deepEqual(await call("getPatientLumisBalance", { therapyId }),
      { version: 1, status: "available", lumis: 80, percent: 80 });
    await assert.rejects(call("getPatientLumisBalance", { therapyId }, "A"), { code: "permission-denied" });
    const reporting = process.env.ENABLE_LUMIS_31_REPORT_QA === "true";
    const projected = () => db.collection("lumis_31_qa_events").get();
    if (reporting) {
      const rows = (await projected()).docs.map((doc) => doc.data());
      assert.equal(rows.filter((row) => row.movement === "granted").length, 2);
      assert.equal(rows.find((row) => row.movement === "voided").lumis, 100);
      const op = rows.find((row) => row.kind === "usage");
      assert.deepEqual(Object.keys(op).sort(), [
        "cached", "crisis", "date", "input", "kind", "model", "observedPenMicros", "output",
        "patientDebitPenMicros", "reasoning", "reservedPenMicros", "schemaVersion", "state", "synthetic",
      ]);
      assert.equal(op.model, null);
      assert.equal(op.crisis, null);
      assert.equal(op.reservedPenMicros, 514000);

      await claimLumisUsage(app, scope, {provider:"fixture-v1", inputTokens:257000, maxOutputTokens:0});
      const result = {outcome:"completed",usage:{input:128500,cachedInput:0,output:0,reasoning:0},
        evidence:{provider:"fixture-v1",operationId:scope.operationId,receiptId:"fixture-policy-report"}};
      await Promise.all([settleLumisUsage(app, scope, result), settleLumisUsage(app, scope, result)]);
      const next = {...scope, operationId:"report-expiry"};
      const expiredAt = Date.now();
      await reserveLumisUsage(app, next, {input:100,cachedInput:0,output:0,reasoning:0}, expiredAt - 120000);
      await recoverLumisUsage(app, next, expiredAt);

      const finalRows = (await projected()).docs.map((doc) => doc.data());
      const terminal = finalRows.find((row) => row.state === "settled");
      assert.equal(terminal.observedPenMicros, 257000);
      assert.equal(terminal.patientDebitPenMicros, 257000);
      assert.equal(terminal.reservedPenMicros, 0);
      assert.equal(finalRows.filter((row) => row.movement === "used").length, 1);
      assert.equal(finalRows.find((row) => row.movement === "used").lumis, 10);
      assert.equal(finalRows.find((row) => row.state === "error").reservedPenMicros, 0);
      assert.equal(finalRows.some((row) => row.pool === "free"), false);
      await publishFixture(2, permitted(2, 175));
      for (const order of [1, 2, 2]) {
        await applySessionBudget(app, {
          therapyId:"synthetic-expiry-only", sessionId:"report-grant-" + order,
          kind:"confirmed", confirmationOrder:order,
        });
      }
      const afterReplacement = (await projected()).docs.map((doc) => doc.data());
      assert.deepEqual(afterReplacement.filter((row) => row.movement === "expired")
        .map((row) => row.lumis), [100]);
      assert.equal(afterReplacement.filter((row) => row.movement === "granted").length, 4);
    } else {
      assert.equal((await projected()).size, 0);
    }


    const login = await fetch("http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic-only", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: `${accounts.B.uid}@example.test`, password, returnSecureToken: true }),
    });
    assert.equal(login.status, 200);
    const { idToken } = await login.json();
    const base = `http://127.0.0.1:8080/v1/projects/${projectId}/databases/(default)/documents`;
    for (const path of ["lumis_31_demo/current", "lumis_31_demo/current/versions/2", "lumis_31_qa_events/blocked"]) {
      const headers = { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" };
      assert.equal((await fetch(`${base}/${path}`, { headers })).status, 403);
      assert.equal((await fetch(`${base}/${path}`, { method: "PATCH", headers, body: "{}" })).status, 403);
    }
  } finally {
    await adminApps.deleteApp(app);
  }
});
