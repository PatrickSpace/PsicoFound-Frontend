import assert from 'node:assert/strict';
import {test} from 'node:test';
import {seedPrivacy17} from './helpers/privacy17-fixtures.mjs';
import {adminApps,adminFirestore} from './helpers/admin-sdk.mjs';
import {httpCall} from './helpers/patient-http.mjs';

test('definitive endpoint is closed when disabled',async()=>{
 assert.equal(process.env.GCLOUD_PROJECT,'demo-lurems-followup');
 assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
 assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
 const app=await seedPrivacy17({currentShared:false});
 const db=adminFirestore.getFirestore(app);
 try {
  await assert.rejects(httpCall('B','manageEmotionalDiaryAi',{}),error=>
   error.code==='failed-precondition' && error.details?.reason==='diary_ai_disabled');
  assert.equal((await db.collection('lumis_usage_qa').get()).size,0);
  assert.equal((await db.collection('therapy_ai_drafts_qa').get()).size,0);
 }finally{await adminApps.deleteApp(app);}
});
