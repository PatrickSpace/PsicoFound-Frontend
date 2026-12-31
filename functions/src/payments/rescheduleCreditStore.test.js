/* eslint-disable max-len */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {buildCreditQuote} = require("./rescheduleCredit");
const {prepareCreditAttempt, settleCreditAttempt} = require("./rescheduleCreditStore");
const env={ENABLE_RESCHEDULE_CREDIT_DEMO: "true", FUNCTIONS_EMULATOR: "true", GCLOUD_PROJECT: "demo-lurems"};
const start=Date.parse("2030-01-01T15:00:00.000Z"); const now=start-3600000;
function fixture(price=10000) {
  const data=new Map();
  const w={currency: "PEN", availableMinor: 500, heldMinor: 0, version: 0};
  const funding={id: "prior", status: "confirmed", appointmentId: "a", patientUid: "p", amountMinor: 10000, currency: "PEN", therapistId: "old", feeMinor: 449};
  const appointment={id: "a", pacienteUid: "p", modalidad: "Online", startAtIso: new Date(start).toISOString(), paymentStatus: "confirmed", paymentOperationId: "prior", paymentSnapshot: {amountMinor: 10000, currency: "PEN"}};
  data.set("reschedule_credit_demo_wallets/p", w);
  data.set("reschedule_credit_demo_fundings/prior", funding);
  data.set("reschedule_credit_demo_slots/new", {status: "available", therapistId: "old"});
  const db={doc: (path)=>path, runTransaction: async (fn)=>{
    const copy=new Map(data); const writes=[];
    const tx={get: async (ref)=>({data: ()=>structuredClone(copy.get(ref))}), set: (ref, v)=>writes.push([ref, v]), update: (ref, v)=>writes.push([ref, {...copy.get(ref), ...v}]), create: (ref, v)=>{
      if (copy.has(ref)) throw Error("exists"); writes.push([ref, v]);
    }};
    const result=await fn(tx);
    for (const [ref, v] of writes)data.set(ref, v);
    return result;
  }};
  const q=buildCreditQuote({appointment, funding, newPriceMinor: price, creditWallet: w, now, slotId: "new", rateId: "r", rateVersion: 1});
  const args={uid: "p", operationId: "newop", quote: q, now, expiresAtMs: now+600000, originalTherapistId: "old"};
  const payment={id: 12345, collector_id: 1, live_mode: false, external_reference: "newop", currency_id: "PEN", transaction_amount: q.dueMinor/100, date_approved: new Date(now).toISOString(), status: "approved"};
  const config={collectorId: "1", mode: "test"};
  return {db, data, q, args, payment, settle: (opts)=>settleCreditAttempt(db, {uid: "p", operationId: "newop", config, now, ...opts}, env)};
}
test("transaction holds original funding, wallet and destination; rejection releases once", async ()=>{
  const f=fixture();
  await prepareCreditAttempt(f.db, f.args, env);
  const w=()=>f.data.get("reschedule_credit_demo_wallets/p");
  assert.deepEqual([w().availableMinor, w().heldMinor], [0, 500]);
  assert.equal(f.data.get("reschedule_credit_demo_slots/new").status, "held");
  assert.equal(f.data.get("reschedule_credit_demo_fundings/prior").heldBy, "newop");
  await assert.rejects(()=>prepareCreditAttempt(f.db, {...f.args, operationId: "parallel"}, env));
  await f.settle({action: "verified_payment", payment: {...f.payment, status: "rejected"}});
  assert.deepEqual([w().availableMinor, w().heldMinor], [500, 0]);
  await f.settle({action: "abandon"});
  assert.deepEqual([w().availableMinor, w().heldMinor], [500, 0]);
});
test("confirmed difference consumes funding once and creates independent funding and fee-review obligation", async ()=>{
  const f=fixture();
  await prepareCreditAttempt(f.db, f.args, env);
  assert.equal((await f.settle({action: "verified_payment", payment: f.payment})).action, "confirm");
  assert.equal((await f.settle({action: "verified_payment", payment: f.payment})).action, "unchanged");
  assert.equal(f.data.get("reschedule_credit_demo_fundings/prior").consumedBy, "newop");
  assert.equal(f.data.get("reschedule_credit_demo_fundings/newop").amountMinor, 10000);
  assert.equal(f.data.get("reschedule_credit_demo_penalties/newop").platformMinor, 0);
  assert.equal(f.data.get("reschedule_credit_demo_penalties/newop").status, "fee_allocation_review");
  assert.equal((await f.settle({action: "verified_payment", payment: {...f.payment, id: 999}})).reason, "duplicate_payment");
});
test("zero due confirms without provider; expiry followed by late payment requires review", async ()=>{
  const f=fixture(6000);
  await prepareCreditAttempt(f.db, f.args, env);
  assert.equal((await f.settle({action: "zero_due"})).action, "confirm");
  assert.equal(f.data.get("reschedule_credit_demo_wallets/p").availableMinor, 1500);
  const g=fixture();
  await prepareCreditAttempt(g.db, g.args, env);
  await g.settle({action: "expire", now: now+600000});
  assert.equal((await g.settle({action: "verified_payment", payment: g.payment, now: now+600001})).reason, "late_or_closed_payment");
  assert.equal(g.data.get("reschedule_credit_demo_fundings/prior").consumedBy, undefined);
});
test("server-only gate denies non-demo", async ()=>{
  const f=fixture();
  await assert.rejects(()=>prepareCreditAttempt(f.db, f.args, {...env, GCLOUD_PROJECT: "production"}));
  assert.equal(f.data.get("reschedule_credit_demo_slots/new").status, "available");
});
const {createCreditCheckout}=require("./rescheduleCreditCheckout");
test("existing Checkout preference builder receives only difference; repeat reuses link", async ()=>{
  const f=fixture();
  await prepareCreditAttempt(f.db, f.args, env);
  let requests=0;
  const config={mode: "test", collectorId: "1", publicOrigin: "https://example.test", notificationUrl: "https://example.test/webhook"};
  const client={createPreference: async (body, key)=>{
    requests++;
    assert.equal(body.items[0].unit_price, 25);
    assert.equal(body.external_reference, "newop");
    assert.equal(key, "lurems-newop");
    return {collector_id: 1, id: "synthetic", sandbox_init_point: "https://sandbox.mercadopago.com.pe/checkout?pref_id=demo"};
  }};
  const first=await createCreditCheckout(f.db, "p", "newop", config, client, now, env);
  const second=await createCreditCheckout(f.db, "p", "newop", config, client, now, env);
  assert.deepEqual(first, second); assert.equal(requests, 1);
  const g=fixture(6000);
  await prepareCreditAttempt(g.db, g.args, env);
  assert.deepEqual(await createCreditCheckout(g.db, "p", "newop", config, client, now, env), {status: "zero_due"});
  assert.equal(requests, 1);
});
