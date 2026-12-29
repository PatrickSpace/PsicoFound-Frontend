import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../functions/package.json',import.meta.url));
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');

test('legacy callback remains isolated when normalized flag is off',async()=>{
  assert.equal(process.env.GCLOUD_PROJECT,'demo-lurems-followup');
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8189');
  const app=initializeApp({projectId:'demo-lurems-followup'},randomUUID());
  const db=getFirestore(app),uid='qa-legacy-'+randomUUID(),id=randomUUID(),reference=randomUUID();
  const user=db.doc('users/'+uid),result=db.doc('patient_identity_36_qa/'+uid);
  const session=db.doc('patient_identity_36_callback_sessions_qa/'+id);
  const ts=Math.floor(Date.now()/1000),appId=randomUUID(),workflowId=randomUUID();
  try {
    await user.set({roles:['patient'],patientOnboardingStatus:'complete'});
    await result.set({status:'pending',method:'didit_callback_mock',reference,
      consentVersion:'didit-pe-dni-qa-v1',consentedAtMs:(ts-1)*1000});
    await session.set({synthetic:true,uid,reference,applicationId:appId,workflowId,workflowVersion:1,
      documentNode:'dni',livenessNode:'live',faceMatchNode:'face',documentType:'PE_DNI',registry:'match'});
    const event={event_id:randomUUID(),timestamp:ts,created_at:ts,environment:'sandbox',session_id:id,
      application_id:appId,workflow_id:workflowId,workflow_version:1,vendor_data:reference,
      status:'Approved',webhook_type:'status.updated',decision:{session_id:id,workflow_id:workflowId,status:'Approved',
        id_verifications:[{node_id:'dni',status:'Approved',document_type:'Identity Card',issuing_state:'PER',
          verification_method:'document',date_of_birth:'1990-01-01'}],
        liveness_checks:[{node_id:'live',status:'Approved'}],face_matches:[{node_id:'face',status:'Approved'}]}};
    const raw=JSON.stringify(event),sig=createHmac('sha256','synthetic-local-webhook-qa-test-only').update(raw).digest('hex');
    const response=await fetch('http://127.0.0.1:5002/demo-lurems-followup/southamerica-east1/diditIdentity36CallbackTest',{
      method:'POST',headers:{'content-type':'application/json','x-timestamp':String(ts),'x-signature':sig},body:raw});
    assert.equal(response.status,204);
    assert.equal((await result.get()).get('status'),'verified');
  } finally {await Promise.all([user.delete(),result.delete(),session.delete()]);await deleteApp(app);}
});
