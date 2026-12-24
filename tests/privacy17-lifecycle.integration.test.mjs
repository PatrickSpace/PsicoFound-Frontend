import assert from "node:assert/strict";
import { test } from "node:test";
import { accounts, password, projectId } from "./helpers/followup-fixtures.mjs";
import { adminApps, adminFirestore } from "./helpers/admin-sdk.mjs";
import { seedPrivacy17 } from "./helpers/privacy17-fixtures.mjs";

test("block confirmation, profile suspension, deletion receipt and withdrawal stay isolated", async () => {
  const app = await seedPrivacy17();
  const db = adminFirestore.getFirestore(app);
  const callHost = `http://127.0.0.1:5001/${projectId}/southamerica-east1`;
  const endpoint = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic";
  const tokens = {};
  for (const who of ["A", "B", "C"]) {
    const response = await fetch(endpoint, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: `${accounts[who].uid}@example.test`, password, returnSecureToken: true }),
    });
    assert.equal(response.ok, true);
    tokens[who] = (await response.json()).idToken;
  }
  const api = async (data, who = "B", name = "managePrivacy17Profile") => {
    const response = await fetch(`${callHost}/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${tokens[who]}` },
      body: JSON.stringify({ data }),
    });
    return response.json();
  };
  const visit = db.doc("citas/privacy-future");
  const slot = db.doc("therapist_availability/privacy-slot");
  const therapy = db.doc("terapias/b-active");
  try {
    for (const id of ["b-active", "b-old"]) {
      await db.doc(`citas/survey-share-${id}`).update({ fecha: "2025-05-07", hora: "10:00" });
    }
    await visit.set({
      terapiaId: "b-active", pacienteUid: accounts.B.uid, terapeutaId: "therapist-a",
      availabilitySlotId: slot.id, estado: "confirmada", modalidad: "remoto", fecha: "2030-05-07",
      hora: "10:00", version: 1,
    });
    await slot.set({ appointmentId: visit.id, status: "booked", therapistId: "therapist-a" });
    const professional = (action, extra = {}, who = "A") =>
      api({ action, ...extra }, who, "managePrivacy17Professional");
    const professionalVisit = db.doc("citas/qa-professional-cancel");
    await professionalVisit.set({
      terapiaId: "b-old", pacienteUid: accounts.B.uid, terapeutaId: "therapist-a",
      availabilitySlotId: "", estado: "confirmada", modalidad: "remoto", fecha: "2030-05-08",
      hora: "10:00", version: 1, paymentStatus: "confirmed", paymentOperationId: "qa-original",
      paymentSnapshot: { amountMinor: 5000, currency: "PEN" },
    });
    await db.doc("payment_operations/qa-original").set({
      status: "confirmed", therapistId: "therapist-a", patientUid: accounts.B.uid,
      provider: "synthetic", paymentReference: "qa-original", amountMinor: 5000,
      externalPaidMinor: 5000, currency: "PEN", appointmentId: professionalVisit.id,
    });
    assert.equal((await professional("start", { confirm: true }, "B")).error.status, "PERMISSION_DENIED");
    assert.equal((await professional("start", { confirm: true })).result.status, "closing");
    assert.equal((await professionalVisit.get()).data().estado, "confirmada");
    const professionalPreview = (await professional("preview_cancel", { appointmentId: professionalVisit.id })).result;
    assert.equal(professionalPreview.line.penaltyMinor, 0);
    assert.equal(professionalPreview.line.refundMinor, 5000);
    const cancellation = { appointmentId: professionalVisit.id, quoteId: professionalPreview.quoteId, confirm: true };
    assert.equal((await professional("cancel", cancellation)).result.status, "cancelled");
    assert.equal((await professional("cancel", cancellation)).result.status, "cancelled");
    const affectedStatus = (await api({ action: "status" })).result;
    assert.equal(affectedStatus.recommendationAvailable, true);
    assert.equal(affectedStatus.eligibleCases[0].amountMinor, 5000);
    const decision = { action: "choose_compensation", caseId: affectedStatus.eligibleCases[0].id, choice: "credit", confirm: true };
    assert.equal((await api(decision, "C")).error.status, "PERMISSION_DENIED");
    await Promise.all([api(decision), api(decision)]);
    assert.equal((await db.doc(`reschedule_credit_demo_wallets/${accounts.B.uid}`).get()).data().availableMinor, 5000);
    assert.equal((await api({ ...decision, choice: "original" })).error.status, "ABORTED");

    const target = { intent: "block", therapistId: "therapist-a" };
    const response = await api({ action: "preview", ...target });
    assert.equal(response.error, undefined, JSON.stringify(response.error));
    const preview = response.result;
    assert.equal(preview.closing, 2);
    assert.equal(preview.lines[0].appointmentId, visit.id);
    assert.equal((await api({ action: "preview", intent: "block", therapistId: "therapist-d" }, "C")).error.status, "PERMISSION_DENIED");
    const confirm = { action: "confirm", ...target, requestId: "block-preview", quoteId: preview.quoteId };
    assert.equal((await api(confirm)).error.status, "ABORTED");
    assert.equal((await visit.get()).data().estado, "confirmada");
    await visit.update({ version: 2 });
    assert.equal((await api({ ...confirm, confirm: true })).error.status, "ABORTED");
    const updated = (await api({ action: "preview", ...target })).result;
    const accepted = { ...confirm, confirm: true, quoteId: updated.quoteId };
    const duplicate = await Promise.all([api(accepted), api(accepted)]);
    assert.deepEqual(duplicate.map(({result}) => result.status), ["active", "active"]);
    assert.equal((await visit.get()).data().estado, "cancelada");
    assert.equal((await slot.get()).data().status, "available");
    assert.equal((await therapy.get()).data().estado, "cancelado");
    assert.equal((await db.doc("terapias/b-old").get()).data().estado, "cancelado");
    assert.equal((await db.doc("terapias/c-old").get()).data().estado, "finalizado");
    assert.equal((await db.doc("citas/session-b-active").get()).data().estado, "realizada");
    assert.equal((await db.collection("privacy_17_cancellations").get()).size, 2);
    assert.equal((await api({ action: "status" })).result.blocked.length, 1);
    const reopen = { therapyId: "b-active", status: "activo", requestId: "blocked-reopen" };
    assert.equal((await api(reopen, "B", "changeTherapyStatus")).error.status, "FAILED_PRECONDITION");
    await api({ action: "unblock", therapistId: "therapist-a" });
    assert.equal((await api({ action: "status" })).result.blocked.length, 0);
    assert.equal((await therapy.get()).data().estado, "cancelado");

    const wallet = db.doc(`reschedule_credit_demo_wallets/${accounts.B.uid}`);
    await wallet.set({ availableMinor: 100, version: 1 });
    const suspend = { intent: "suspend" };
    const suspendPreview = (await api({ action: "preview", ...suspend })).result;
    assert.equal(suspendPreview.balance, 100);
    const suspended = await api({ action: "confirm", ...suspend, requestId: "suspend-preview",
      quoteId: suspendPreview.quoteId, confirm: true, walletChoice: "retain" });
    assert.equal(suspended.result.status, "suspended");
    assert.equal((await wallet.get()).data().availableMinor, 100);
    assert.equal((await api({}, "B", "getRecommendedTherapists")).error.status, "PERMISSION_DENIED");
    assert.equal((await api({ action: "reactivate" })).result.status, "active");
    const deletion = { intent: "request_deletion" };
    const deletionPreview = (await api({ action: "preview", ...deletion })).result;
    const deletionRequest = { action: "confirm", ...deletion, requestId: "delete-receipt",
      quoteId: deletionPreview.quoteId, confirm: true, scope: "patient" };
    const closed = await api(deletionRequest);
    assert.equal(closed.result?.status, "deletion_requested");
    assert.match(closed.result.receipt.code, /^QA-/);
    assert.equal((await wallet.get()).data().availableMinor, 0);
    assert.equal((await api({}, "B", "exportOwnData")).error.status, "PERMISSION_DENIED");
    assert.equal((await api(deletionRequest)).result.receipt.code, closed.result.receipt.code);
    assert.equal((await api({ action: "status" })).result.refunds.length, 1);
    assert.equal((await api({ action: "withdraw" })).result.status, "active");
    const state = (await api({ action: "status" })).result;
    assert.equal(state.receipt.status, "withdrawn");
    assert.equal((await visit.get()).data().estado, "cancelada");
    assert.equal((await wallet.get()).data().availableMinor, 0);
    assert.equal((await therapy.get()).exists, true);
    assert.equal((await db.collection("account_deletion_jobs").get()).size, 0);
  } finally {
    await adminApps.deleteApp(app);
  }
});
