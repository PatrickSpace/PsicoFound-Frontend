import assert from 'node:assert/strict';
import {test} from 'node:test';
import {seedPrivacy17} from './helpers/privacy17-fixtures.mjs';
import {adminApps,adminFirestore} from './helpers/admin-sdk.mjs';
import {httpCall} from './helpers/patient-http.mjs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {applySessionBudget}=require('../functions/src/lumis/sessionBudget');

test('synthetic callable invokes authenticated transport exactly once',async()=>{
 assert.equal(process.env.GCLOUD_PROJECT,'demo-lurems-followup');
 const app=await seedPrivacy17({currentShared:false});
 const db=adminFirestore.getFirestore(app);
 const call=(name,data)=>httpCall('B',name,{therapyId:'b-active',...data});
 try {
  await call('manageAiContextConsent28',{action:'grant',revision:0,confirm:true});
  const state=await call('manageAiDraft28',{action:'resume'});
  const draft=await call('manageAiDraft28',{action:'create',generation:state.generation,
   consentRevision:state.consentRevision,operationId:'auth-transport-start'});
  await db.doc('citas/auth-session').set({pacienteUid:'patient-b',terapiaId:'b-active',
   estado:'confirmada',paymentStatus:'confirmed'});
  await applySessionBudget(app,{therapyId:'b-active',sessionId:'auth-session',
   kind:'confirmed',confirmationOrder:1});
  const request={action:'append',draftId:draft.draftId,version:0,
   operationId:'auth-transport-turn',text:'Un ejemplo sintético'};
  const result=await call('manageAiDraft28',request);
  assert.equal(result.state,'saved');
  assert.deepEqual(await call('manageAiDraft28',request),result);
  const rows=await db.collection('lumis_usage_qa').get();
  assert.equal(rows.size,1);
  assert.equal(rows.docs[0].get('status'),'settled');
  assert.equal(rows.docs[0].get('actualMicros'),41);
  assert.equal(JSON.stringify(rows.docs[0].data()).includes('synthetic-key'),false);
 }finally{await adminApps.deleteApp(app);}
});
