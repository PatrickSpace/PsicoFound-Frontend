import assert from 'node:assert/strict';
import {test} from 'node:test';
import {seedPrivacy17} from './helpers/privacy17-fixtures.mjs';
import {adminApps,adminFirestore} from './helpers/admin-sdk.mjs';
import {httpCall} from './helpers/patient-http.mjs';
test('flag off keeps legacy continuity',async()=>{
 assert.match(process.env.GCLOUD_PROJECT || '', /^demo-/);
 assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:[0-9]+$/);
 assert.ok(process.env.QA_ISOLATION_TOKEN);
 const app=adminApps.getApps()[0] || adminApps.initializeApp({projectId:process.env.GCLOUD_PROJECT});
 const guard=await adminFirestore.getFirestore(app).doc('qa_isolation_guard/owner').get();
 assert.equal(guard.get('token'),process.env.QA_ISOLATION_TOKEN);
 const db=adminFirestore.getFirestore(await seedPrivacy17({currentShared:false}));
 await db.doc('privacy_17_patients/patient-b/affected/b-other').set({status:'eligible_for_matching'});
 await db.doc('emotional_checkins/prior-granular-off').set({pacienteUid:'patient-b',terapiaId:'b-other',mood:'SYN',note:'SYN'});
 const call=(who,action,more={})=>httpCall(who,'managePrivacy17Continuity',{action,therapyId:'b-active',...more});
 await call('B','save',{previousTherapyId:'b-other',sections:['diary'],revision:0,confirm:true});
 assert.deepEqual((await call('A','read')).sections.diary,[{id:'prior-granular-off',mood:'SYN',note:'SYN'}]);
});
