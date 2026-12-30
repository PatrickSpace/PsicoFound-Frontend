const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const localRequire = require('node:module').createRequire(require('node:path').resolve(__dirname, '../package.json'));
const {initializeApp} = localRequire('firebase-admin/app');
const {getFirestore} = localRequire('firebase-admin/firestore');
(async () => {
  assert.equal(process.env.GCLOUD_PROJECT, 'demo-referral-contract');
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8180');
  const db = getFirestore(initializeApp({projectId: 'demo-referral-contract'}));
  const policy = {version:'synthetic-v1', termsUrl:'https://app.lurems.lat/terminos', privacyUrl:'https://app.lurems.lat/privacidad'};
  await db.doc('legal_settings/current').set(policy);
  const create = await fetch('http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({email:'synthetic@example.test',password:'synthetic-pass-123',returnSecureToken:true})});
  assert.equal(create.status, 200); const user = await create.json();
  const url = 'http://127.0.0.1:5101/demo-referral-contract/southamerica-east1/finalizeRegistration';
  const data = {intent:'patient', referral:'a'.repeat(43), legalAccepted:true, legalVersion:policy.version, termsUrl:policy.termsUrl, privacyUrl:policy.privacyUrl};
  async function call(body, token) { return fetch(url,{method:'POST',headers:{'content-type':'application/json',...(token ? {authorization:'Bearer '+token}:{})},body:JSON.stringify({data:body})}); }
  assert.equal((await call(data)).status, 401);
  assert.equal((await call({...data,legalAccepted:false},user.idToken)).status, 400);
  assert.equal((await call(data,user.idToken)).status, 200);
  assert.equal((await call(data,user.idToken)).status, 200);
  const key = createHash('sha256').update('lurems-app-patient-v1:'+user.localId).digest('hex');
  const queue = await db.collection('affiliateRegistrationQueue').get();
  assert.equal(queue.size,1); assert.equal(queue.docs[0].id,key);
  assert.equal(queue.docs[0].get('referral'),data.referral);
  console.log('Synthetic auth, consent, referral and retry passed');
  await db.terminate();
})().catch(e=>{console.error(e);process.exitCode=1});
