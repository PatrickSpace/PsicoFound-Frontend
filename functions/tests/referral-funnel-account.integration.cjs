// Run against the two demo emulator suites. For the second run, restart only Web
// Functions with ENABLE_REFERRAL_FUNNEL_P1=false and run with EXPECT_FUNNEL_OFF=true.
const assert = require("node:assert/strict");
const {createHash, randomBytes} = require("node:crypto");
const {initializeApp} = require("firebase-admin/app");
const {getFirestore, Timestamp} = require("firebase-admin/firestore");
const {test} = require("node:test");

if (process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error("Unset FIRESTORE_EMULATOR_HOST so the two demo clients can use separate ports.");
}
const appDb = getFirestore(initializeApp({projectId: "demo-lurems-app"}, "web"));
appDb.settings({host: "127.0.0.1:8280", ssl: false});
const crmDb = getFirestore(initializeApp({projectId: "demo-lurems-crm"}, "crm"));
crmDb.settings({host: "127.0.0.1:8180", ssl: false});
const project = "http://127.0.0.1:5201/demo-lurems-app/southamerica-east1/";
const hash = (s) => createHash("sha256").update(s).digest("hex");
const key = (uid) => hash("lurems-app-patient-v1:" + uid);
const queue = (uid) => appDb.doc("referralFunnelAccountQueue/" + key(uid));
const legal = {version: "2026-08-24", termsUrl: "https://app.lurems.lat/terminos",
  privacyUrl: "https://app.lurems.lat/privacidad"};

async function post(url, body, headers = {}) {
  const res = await fetch(url, {method: "POST", signal: AbortSignal.timeout(45000),
    headers: {"Content-Type": "application/json", ...headers}, body: JSON.stringify(body)});
  assert.equal(res.status, 200, (await res.clone().text()).slice(0, 200));
  return res;
}
async function signup() {
  return (await post("http://127.0.0.1:9299/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key",
      {email: randomBytes(10).toString("hex") + "@example.test", password: "Synthetic-only-6218!",
        returnSecureToken: true})).json();
}
async function register(session, referral, fields = {}) {
  await post(project + "finalizeRegistration", {data: {
    intent: "patient", legalAccepted: true, legalVersion: legal.version,
    termsUrl: legal.termsUrl, privacyUrl: legal.privacyUrl, referral, ...fields,
  }}, {Authorization: "Bearer " + session.idToken});
}
async function worker() {
  await post(project + "flushAffiliateRegistrations-0", {},
      {"X-CloudScheduler-ScheduleTime": new Date().toISOString()});
}
async function journey() {
  const id = randomBytes(6).toString("hex"), affiliate = randomBytes(10).toString("hex");
  const referral = randomBytes(32).toString("base64url");
  const now = Date.now();
  await Promise.all([
    crmDb.doc("crmAffiliates/" + affiliate).set({campaignId: affiliate}),
    crmDb.doc("crmReferralCampaigns/" + affiliate).set({status: "active"}),
    crmDb.doc("crmReferralCodes/" + id).set({status: "active", affiliateId: affiliate, campaignId: affiliate}),
    crmDb.doc("crmReferralIntents/" + hash(referral)).set({codeId: id, affiliateId: affiliate,
      campaignId: affiliate, confirmedAt: now, expiresAt: Timestamp.fromMillis(now + 3600000),
      funnelVisitorId: randomBytes(32).toString("base64url")}),
  ]);
  const res = await post("http://127.0.0.1:5100/r/__funnel", {action: "app", referral},
      {Origin: "http://127.0.0.1:5174"});
  assert.equal((await res.json()).status, "accepted");
  return {affiliate, referral};
}
async function accounts(affiliate) {
  const docs = await crmDb.collection("crmReferralFunnelMonths").doc(affiliate).collection("months").get();
  return docs.docs.reduce((total, doc) => total + (doc.get("newAccounts") || 0), 0);
}
test("the Web producer respects Auth ownership, chronology and its flag", async (t) => {
  try {
    await appDb.doc("legal_settings/current").set(legal);
    if (process.env.EXPECT_FUNNEL_OFF === "true") {
      const {affiliate, referral} = await journey();
      const user = await signup();
      await register(user, referral);
      await worker();
      assert.equal((await queue(user.localId).get()).exists, false);
      assert.equal((await appDb.doc("users/" + user.localId).get()).exists, true);
      assert.equal(await accounts(affiliate), 0);
      return;
    }
    await t.test("an Auth account created before the journey does not convert", async () => {
      const user = await signup();
      await new Promise((resolve) => setTimeout(resolve, 2100));
      const {affiliate, referral} = await journey();
      await register(user, referral);
      const pending = await queue(user.localId).get();
      assert.equal(pending.get("status"), "pending");
      assert.equal(pending.get("purgeAt"), undefined);
      await worker();
      const terminal = await queue(user.localId).get();
      assert.equal(terminal.get("status"), "excluded");
      assert.ok(Math.abs(terminal.get("purgeAt").toMillis() - (Date.now() + 90 * 86400000)) < 10000);
      assert.equal(await accounts(affiliate), 0);
    });
    await t.test("the callable attributes only the authenticated account", async () => {
      const victim = await signup();
      const {affiliate, referral} = await journey();
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const user = await signup();
      await register(user, referral, {uid: victim.localId, accountKey: key(victim.localId)});
      assert.equal((await queue(user.localId).get()).get("uid"), user.localId);
      await worker();
      const delivered = await queue(user.localId).get();
      assert.equal(delivered.get("status"), "delivered");
      assert.ok(Math.abs(delivered.get("purgeAt").toMillis() - (Date.now() + 90 * 86400000)) < 10000);
      assert.equal((await queue(victim.localId).get()).exists, false);
      assert.equal((await crmDb.doc("crmReferralFunnelEvents/" +
        hash("funnel.account:" + key(victim.localId))).get()).exists, false);
      assert.equal(await accounts(affiliate), 1);
    });
  } finally {
    await Promise.all([appDb.terminate(), crmDb.terminate()]);
  }
});
