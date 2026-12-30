import assert from 'node:assert/strict';
import {test} from 'node:test';
import {adminApps,adminFirestore} from './helpers/admin-sdk.mjs';
import {password} from './helpers/followup-fixtures.mjs';

test('goals flag off preserves legacy selection',async()=>{
  assert.ok(process.env.QA_ISOLATION_TOKEN);
  assert.match(process.env.GCLOUD_PROJECT||'',/^demo-/);
  assert.match(process.env.FIRESTORE_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
  assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST||'',/^127\.0\.0\.1:\d+$/);
  assert.match(process.env.OFF_FUNCTIONS_HOST||'',/^127\.0\.0\.1:\d+$/);
  const app=adminApps.getApps()[0]||adminApps.initializeApp({projectId:process.env.GCLOUD_PROJECT});
  const db=adminFirestore.getFirestore(app);
  assert.equal((await db.doc('qa_isolation_guard/owner').get()).get('token'),process.env.QA_ISOLATION_TOKEN);
  await db.doc('privacy_17_continuity/b-active').set({patientUid:'patient-b',targetTherapistId:'therapist-a',previousTherapyId:'b-other',sections:['goals'],revision:1});
  async function call(uid,action,extra={}) {
    const auth=await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`${uid}@example.test`,password,returnSecureToken:true})});
    assert.equal(auth.ok,true);const {idToken}=await auth.json();
    const res=await fetch(`http://${process.env.OFF_FUNCTIONS_HOST}/${process.env.GCLOUD_PROJECT}/southamerica-east1/managePrivacy17Continuity`,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${idToken}`},body:JSON.stringify({data:{action,therapyId:'b-active',...extra}})});
    return {status:res.status,body:await res.json()};
  }
  const status=await call('patient-b','status');assert.equal(status.status,200);assert.equal(status.body.result.granularGoals,undefined);
  const old=await call('professional-a','read');assert.equal(old.status,200);assert.ok(old.body.result.sections.goals.length>0);
  const fresh=await call('patient-b','goals',{previousTherapyId:'b-other'});assert.notEqual(fresh.status,200);
});
