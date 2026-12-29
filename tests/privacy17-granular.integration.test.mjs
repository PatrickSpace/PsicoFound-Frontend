import assert from 'node:assert/strict';
import {test} from 'node:test';
import {seedPrivacy17} from './helpers/privacy17-fixtures.mjs';
import {adminApps,adminFirestore} from './helpers/admin-sdk.mjs';
import {httpCall} from './helpers/patient-http.mjs';
test('granular continuity preserves isolation and revocation',async()=>{
 assert.match(process.env.GCLOUD_PROJECT || '', /^demo-/);
 assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:[0-9]+$/);
 assert.ok(process.env.QA_ISOLATION_TOKEN);
 const app=adminApps.getApps()[0] || adminApps.initializeApp({projectId:process.env.GCLOUD_PROJECT});
 const guard=await adminFirestore.getFirestore(app).doc('qa_isolation_guard/owner').get();
 assert.equal(guard.get('token'),process.env.QA_ISOLATION_TOKEN);
 const db=adminFirestore.getFirestore(await seedPrivacy17({currentShared:false}));
 await db.doc('privacy_17_patients/patient-b/affected/b-other').set({status:'eligible_for_matching'});
 for(const [id,data] of Object.entries({one:{},two:{},archived:{archived:true},foreign:{pacienteUid:'patient-c'},other:{terapiaId:'b-active'},wrongtherapist:{terapeutaId:'therapist-a'}}))
  await db.doc('therapy_diary_entries/'+id).set({pacienteUid:'patient-b',terapiaId:'b-other',terapeutaId:'therapist-d',emotions:[{mood:'SYN',intensity:3}],note:'PRIVATE',...data});
 const call=(who,action,more={})=>httpCall(who,'managePrivacy17Continuity',{action,therapyId:'b-active',...more});
 const pointer=db.doc('privacy_17_continuity/b-active');
 await pointer.set({patientUid:'patient-b',targetTherapistId:'therapist-a',previousTherapyId:'b-other',sections:['diary'],revision:1});
 assert.deepEqual((await call('A','read')).sections.diary,[]);
 const base={previousTherapyId:'b-other',sections:['diary'],confirm:true};
 for(const id of ['foreign','archived','other','wrongtherapist']) await assert.rejects(call('B','save',{...base,revision:1,diaryEntryIds:[id]}));
 await assert.rejects(call('D','read'),{code:'permission-denied'});
 assert.equal((await call('B','save',{...base,revision:1,diaryEntryIds:['one']})).revision,2);
 assert.deepEqual((await call('A','read')).sections.diary,[{id:'one',emotions:[{mood:'SYN',intensity:3}]}]);
 await assert.rejects(call('B','save',{...base,revision:1,diaryEntryIds:['two']}),{code:'aborted'});
 await db.doc('therapy_diary_entries/one').update({archived:true});
 assert.deepEqual((await call('A','read')).sections.diary,[]);
 assert.equal((await call('B','save',{...base,revision:2,diaryEntryIds:[]})).revision,3);
 assert.deepEqual((await call('A','read')).sections.diary,[]);
 assert.equal((await call('B','save',{...base,sections:[],revision:3})).revision,4);
 assert.deepEqual((await call('A','read')).sections,{});
 const attempts=await Promise.allSettled([
  call('B','save',{...base,revision:4,diaryEntryIds:['two']}),
  call('B','save',{...base,revision:4,diaryEntryIds:[]})]);
 assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(attempts.filter(x=>x.status==='rejected' && x.reason.code==='aborted').length,1);
 await db.doc('privacy_17_patients/patient-b/blocked/therapist-a').set({blocked:true});
 await assert.rejects(call('A','read'));
 await db.doc('privacy_17_patients/patient-b/blocked/therapist-a').delete();
 await db.doc('privacy_17_patients/patient-b/affected/b-other').update({status:'revoked'});
 await assert.rejects(call('A','read'),{code:'permission-denied'});
});
