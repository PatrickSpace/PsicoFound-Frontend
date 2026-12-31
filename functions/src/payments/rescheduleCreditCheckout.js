/* eslint-disable max-len */
const {rescheduleCreditEnabled, assertQuote} = require("./rescheduleCredit");
const {buildCheckoutPreference} = require("./checkoutPreference");
const {checkoutUrl} = require("./mercadoPago");

// Only the synthetic candidate can call this helper. A client injected by the
// isolated test harness is mandatory; providerClient() is never constructed here.
async function createCreditCheckout(db, uid, operationId, config, client, now = Date.now(), env = process.env) {
  if (!rescheduleCreditEnabled(env) || config?.mode !== "test" || typeof client?.createPreference !== "function" ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(operationId)) throw new Error("Checkout demo no habilitado.");
  const ref = db.doc("reschedule_credit_demo_attempts/" + operationId);
  const operation = await db.runTransaction(async (tx) => {
    const op = (await tx.get(ref)).data();
    if (!op || op.uid !== uid || op.status !== "awaiting_payment" || op.expiresAtMs <= now) throw new Error("Intento no disponible.");
    assertQuote(op.quote);
    if (op.quote.dueMinor === 0) return op;
    if (op.checkoutUrl) return op;
    if (op.checkoutLeaseUntil > now) throw new Error("Checkout en preparación.");
    tx.update(ref, {checkoutLeaseUntil: now+30000});
    return op;
  });
  if (operation.quote.dueMinor === 0) return {status: "zero_due"};
  if (operation.checkoutUrl) return {status: "checkout", url: checkoutUrl({sandbox_init_point: operation.checkoutUrl}, config)};
  try {
    const body = buildCheckoutPreference(operationId, {currency: "PEN", amountMinor: operation.quote.dueMinor,
      expiresAt: {toDate: ()=>new Date(operation.expiresAtMs)}}, config, now);
    const preference = await client.createPreference(body, `lurems-${operationId}`);
    if (String(preference.collector_id) !== config.collectorId) throw new Error("Comercio incorrecto.");
    const url = checkoutUrl(preference, config);
    await db.runTransaction(async (tx) => {
      const current=(await tx.get(ref)).data();
      if (current?.status !== "awaiting_payment" || current.expiresAtMs <= now || current.quote.quoteId !== operation.quote.quoteId) throw new Error("Intento cerrado; revisar eventual pago.");
      tx.update(ref, {checkoutUrl: url, preferenceId: String(preference.id), checkoutLeaseUntil: 0});
    });
    return {status: "checkout", url};
  } catch (error) {
    await db.runTransaction(async (tx) => {
      const current=(await tx.get(ref)).data();
      if (current?.status==="awaiting_payment" && current.checkoutLeaseUntil===now+30000) tx.update(ref, {checkoutLeaseUntil: 0});
    });
    throw error;
  }
}
module.exports = {createCreditCheckout};
