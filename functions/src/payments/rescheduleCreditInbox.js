/* eslint-disable max-len */
const {rescheduleCreditEnabled} = require("./rescheduleCredit");
const {reschedulePreviewEnabled} = require("./reschedulePenalty");
const {ingestPaymentNotification, processInbox} = require("./paymentAutomation");
const {manageRescheduleQA} = require("../appointments/appointmentHandlers");
const {Timestamp} = require("firebase-admin/firestore");
const {providerClient} = require("./mercadoPago");
const {settleNewBookingCredit, collection: NEW_DEMO_BOOKINGS}=require("./newBookingCredit");

// No deployed endpoint and no real provider client. An adapter established in
// the isolated QA harness must inject an explicit test fixture client.
const inboxCollection = "reschedule_credit_demo_inbox";
const assertDemo = () => {
  if (!rescheduleCreditEnabled() || !reschedulePreviewEnabled()) throw new Error("Recuperación demo no habilitada.");
};
const assertConfig = (config) => {
  assertDemo();
  if (config?.mode !== "test" || !/^\d+$/.test(String(config.collectorId || ""))) throw new Error("Configuración sintética inválida.");
};
async function applyDemoProviderPayment(db, payment, config, clock=Date.now) {
  assertConfig(config);
  const attemptId=String(payment?.external_reference || "");
  if (!/^[a-f0-9]{64}$/.test(attemptId)) return {ignored: true};
  const attempt=(await db.doc(`reschedule_qa_operations/${attemptId}`).get()).data();
  if (!attempt?.dynamicCredit) {
    const booking=(await db.doc(`${NEW_DEMO_BOOKINGS}/${attemptId}`).get()).data();
    if (!booking) return {ignored: true};
    return settleNewBookingCredit(db, {id: attemptId, uid: booking.uid, action: "payment", payment, config, now: clock()});
  }
  return manageRescheduleQA({auth: {uid: attempt.uid}, data: {action: "verified_payment", attemptId}},
      {db, clock, requireAccess: async ()=>{}, internalDemo: true, payment, config});
}
async function ingestDemoNotification(req, res, {db, config, secret}) {
  assertConfig(config);
  if (!db || !secret) throw new Error("Inyectar fixtures sintéticos.");
  return ingestPaymentNotification(req, res, {db, config, secret, inboxCollection});
}
async function processDemoInbox(db, id, client, config, clock=Date.now) {
  assertConfig(config);
  if (!client || typeof client.getPayment !== "function") throw new Error("Inyectar cliente sintético.");
  return processInbox(db, id, client, config, {inboxCollection,
    applyPayment: (d, p, c)=>applyDemoProviderPayment(d, p, c, clock)});
}
async function expireDemoAttempt(db, attemptId, clock=Date.now) {
  assertDemo();
  const attempt=(await db.doc(`reschedule_qa_operations/${attemptId}`).get()).data();
  if (!attempt?.dynamicCredit || attempt.status !== "awaiting_payment") return {ignored: true};
  return manageRescheduleQA({auth: {uid: attempt.uid}, data: {action: "expire", attemptId}},
      {db, clock, requireAccess: async ()=>{}, internalDemo: true});
}
// Designed for emulator scheduler/test harness. Production never executes
// this function. Read expiry candidates
// in a single-field query (no production index or migration needed).
async function recoverDemoCreditAttempts(db, {client, config, clock=Date.now}) {
  assertConfig(config);
  if (!client || typeof client.searchPayments !== "function") throw new Error("Inyectar cliente sintético.");
  const now=clock();
  const inbox=await db.collection(inboxCollection).where("nextAttemptAt", "<=", Timestamp.fromMillis(now)).get();
  for (const doc of inbox.docs) if (doc.data().status==="pending") await processDemoInbox(db, doc.id, client, config, clock);
  const active=await db.collection("reschedule_qa_operations").where("dynamicCredit", "==", true).get();
  for (const doc of active.docs) {
    const attempt=doc.data();
    if (now-attempt.expiresAt.toMillis()>7*86400000) continue;
    // Recover missing webhooks and treat an eventual late approval as review.
    if (attempt.quote.dueMinor>0) {
      try {
        const found=await client.searchPayments(doc.id);
        for (const payment of found) {
          if (payment.external_reference!==doc.id) continue;
          await applyDemoProviderPayment(db, payment, config, clock);
        }
      } catch {
        await db.doc(`reschedule_credit_demo_review/${doc.id}_provider`).set({attemptId: doc.id, reason: "provider_unavailable"});
      }
    }
    if (attempt.status==="awaiting_payment" && attempt.expiresAt.toMillis()<=now) await expireDemoAttempt(db, doc.id, clock);
  }
  const bookings=await db.collection(NEW_DEMO_BOOKINGS).where("expiresAt", "<=", Timestamp.fromMillis(now+86400000)).get();
  for (const doc of bookings.docs) {
    const attempt=doc.data();
    if (now-attempt.expiresAt.toMillis()>7*86400000) continue;
    try {
      for (const payment of await client.searchPayments(doc.id)) {
        if (payment.external_reference===doc.id) await applyDemoProviderPayment(db, payment, config, clock);
      }
    } catch {
      await db.doc(`reschedule_credit_demo_review/${doc.id}_provider`).set({attemptId: doc.id, reason: "provider_unavailable"});
    }
    if (attempt.status==="awaiting_payment" && attempt.expiresAt.toMillis()<=now) {
      await settleNewBookingCredit(db, {id: doc.id, uid: attempt.uid, action: "expire", now});
    }
  }
}
// Synthetic API responses are supplied by server-only QA fixtures. The
// provider client's fetcher NEVER accesses network or a real token.
function firestoreFixtureClient(db) {
  assertDemo();
  return providerClient("demo-fixture-no-real-token", async (value)=>{
    const url=new URL(value);
    const match=/^\/v1\/payments\/(\d+)$/.exec(url.pathname);
    if (match) {
      const fixture=(await db.doc(`reschedule_credit_demo_provider_fixtures/${match[1]}`).get()).data();
      return {ok: Boolean(fixture), status: fixture?200:404, json: async ()=>fixture};
    }
    if (url.pathname==="/v1/payments/search") {
      const id=url.searchParams.get("external_reference");
      if (!/^[a-f0-9]{64}$/.test(id || "")) throw new Error("Referencia sintética inválida.");
      const docs=await db.collection("reschedule_credit_demo_provider_fixtures").where("external_reference", "==", id).get();
      return {ok: true, json: async ()=>({results: docs.docs.map((doc)=>doc.data())})};
    }
    throw new Error("La recuperación demo no permite otros recursos del proveedor.");
  });
}
async function scheduledDemoRecovery(db, clock=Date.now) {
  assertDemo();
  return recoverDemoCreditAttempts(db, {client: firestoreFixtureClient(db), config: {mode: "test", collectorId: "1"}, clock});
}
module.exports={applyDemoProviderPayment, ingestDemoNotification, processDemoInbox, expireDemoAttempt, recoverDemoCreditAttempts, scheduledDemoRecovery};
