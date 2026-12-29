import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
const require=createRequire(new URL("../functions/package.json", import.meta.url));
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore}=require('firebase-admin/firestore');
const {agendaDate}=require('./src/appointments/schedulePolicy.mjs');

// These fixtures only run against the fresh, dedicated Firestore emulator.
test('V3 synthetic webhook endpoint: binding, signals, revocation and replay', async()=>{
  assert.equal(process.env.GCLOUD_PROJECT,'demo-lurems-followup');
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8189');
  const app=initializeApp({projectId:'demo-lurems-followup'},randomUUID());
  const db=getFirestore(app), uid='qa-didit-'+randomUUID();
  const ref=db.doc('patient_identity_36_qa/'+uid), user=db.doc('users/'+uid);
  const sessions=[];
  const secret='synthetic-local-webhook-qa-test-only';
  const sorted=x=>Array.isArray(x)?x.map(sorted):x&&typeof x==='object'?
    Object.fromEntries(Object.keys(x).sort().map(k=>[k,sorted(x[k])])):x;
  const send=async (event,{sig,header='x-signature-v2',raw}={})=>{
    const body=raw ?? JSON.stringify(event);
    const signature=sig ?? createHmac('sha256',secret).update(JSON.stringify(sorted(event))).digest('hex');
    const r=await fetch('http://127.0.0.1:5002/demo-lurems-followup/southamerica-east1/diditIdentity36CallbackTest',{
      method:'POST',headers:{'content-type':'application/json','x-timestamp':String(event.timestamp),[header]:signature},body});
    return r.status;
  };
  const prepare=async ()=>{
    const id=randomUUID(),reference=randomUUID(), ts=Math.floor(Date.now()/1000);
    const session=db.doc('patient_identity_36_callback_sessions_qa/'+id);
    sessions.push(session);
    const binding={synthetic:true,uid,reference,applicationId:randomUUID(),workflowId:randomUUID(),workflowVersion:1,
      documentNode:'dni',livenessNode:'live',faceMatchNode:'face',registryNode:'registry',documentType:'PE_DNI'};
    await user.set({roles:['patient'],patientOnboardingStatus:'complete'});
    await session.set(binding);
    await ref.set({status:'pending',method:'didit_callback_v3_mock',reference,
      consentVersion:'didit-pe-dni-qa-v1',consentedAtMs:(ts-1)*1000});
    const day=agendaDate(new Date(ts*1000)), dob=String(Number(day.slice(0,4))-18)+day.slice(4);
    return {session,binding,event:{event_id:randomUUID(),timestamp:ts,created_at:ts,environment:'sandbox',
      session_id:id,application_id:binding.applicationId,workflow_id:binding.workflowId,workflow_version:1,
      vendor_data:reference,status:'Approved',webhook_type:'status.updated',decision:{session_id:id,
        workflow_id:binding.workflowId,status:'Approved',
        id_verifications:[{node_id:'dni',status:'Approved',document_type:'Identity Card',issuing_state:'PER',verification_method:'document',date_of_birth:dob}],
        liveness_checks:[{node_id:'live',status:'Approved'}],face_matches:[{node_id:'face',status:'Approved'}],
        database_validations:[{node_id:'registry',status:'Approved',issuing_state:'PER',match_type:'full_match',validations:[{service_id:'per_dni',outcome_code:'MATCH'}]}]}}};
  };
  try {
    let {event}=await prepare();
    assert.equal(await send(event,{sig:'0'.repeat(64)}),401);
    assert.equal(await send(event,{header:'x-signature-simple'}),401);
    assert.equal(await send({...event,timestamp:event.timestamp-600}),401);
    assert.equal(await send({...event,vendor_data:randomUUID()}),403);
    event.metadata={label:'Información sintética',nested:{z:2,a:1}};
    const py = 'import sys,json,hmac,hashlib; d=json.load(sys.stdin); b=json.dumps(d,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode(); print(hmac.new(b"synthetic-local-webhook-qa-test-only",b,hashlib.sha256).hexdigest())';
    const independent=execFileSync('python3',['-c',py],{input:JSON.stringify(event),encoding:'utf8'}).trim();
    assert.equal(await send(event,{sig:independent,raw:JSON.stringify(event,null,2)}),204);
    const verified=(await ref.get()).data(); assert.equal(verified.status,'verified');
    assert.deepEqual(Object.keys(verified).sort(),['consentVersion','consentedAtMs','decidedAtMs','method','reference','status']);
    assert.equal(await send(event),204);
    assert.deepEqual((await ref.get()).data(),verified);
    const adverse={...event,event_id:randomUUID(),status:'Declined',
      decision:{...event.decision,status:'Declined'}};
    assert.equal(await send(adverse),204);
    assert.equal((await ref.get()).get('status'),'review');
    assert.equal(await send({...event,event_id:randomUUID()}),204);
    assert.equal((await ref.get()).get('status'),'review');
    for(const mutate of [
      e=>{e.decision.session_id=randomUUID();},
      e=>{e.decision.database_validations=[];},
      e=>{e.decision.database_validations[0].validations[0].service_id='other';},
      e=>{e.decision.database_validations[0].validations[0].outcome_code='INCONCLUSIVE';},
      e=>{e.decision.liveness_checks=[];},
      e=>{e.decision.face_matches=[];},
      e=>{e.decision.id_verifications[0].document_type='Passport';},
    ]) {
      ({event}=await prepare()); mutate(event); assert.equal(await send(event),204);
      assert.notEqual((await ref.get()).get('status'),'verified');
    }
    ({event}=await prepare()); event.decision.id_verifications[0].date_of_birth='2020-01-01';
    assert.equal(await send(event),204); assert.equal((await ref.get()).get('reason'),'underage');
    ({event}=await prepare()); await ref.update({status:'revoked'});
    assert.equal(await send(event),204); assert.equal((await ref.get()).get('status'),'revoked');
    ({event}=await prepare()); await ref.update({method:'didit_callback_mock',status:'verified'});
    assert.equal(await send(event),403);
  } finally {
    await Promise.all([user.delete(),ref.delete(),...sessions.map(x=>x.delete())]);
    await deleteApp(app);
  }
});
