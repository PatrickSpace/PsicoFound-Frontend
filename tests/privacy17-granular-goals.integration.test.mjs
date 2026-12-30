import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seedPrivacy17 } from './helpers/privacy17-fixtures.mjs';
import { adminApps, adminFirestore } from './helpers/admin-sdk.mjs';
import { httpCall } from './helpers/patient-http.mjs';
import {password} from './helpers/followup-fixtures.mjs';

test('explicit versioned goals restrict continuity', async () => {
  assert.ok(process.env.QA_ISOLATION_TOKEN);
  assert.match(process.env.GCLOUD_PROJECT || '', /^demo-/);
  assert.match(process.env.FIRESTORE_EMULATOR_HOST || '', /^127\.0\.0\.1:\d+$/);
  const app = adminApps.getApps()[0] || adminApps.initializeApp({ projectId: process.env.GCLOUD_PROJECT });
  const db = adminFirestore.getFirestore(app);
  assert.equal((await db.doc('qa_isolation_guard/owner').get()).get('token'), process.env.QA_ISOLATION_TOKEN);
  await seedPrivacy17({ currentShared: false });
  await db.doc('privacy_17_patients/patient-b/affected/b-other').set({status:'eligible_for_matching'});
  const batch = db.batch();
  for (let i = 0; i < 55; i++) batch.set(db.doc(`therapy_goals/g${String(i).padStart(2,'0')}`), {
    pacienteUid:'patient-b', terapiaId:'b-other', terapeutaId:'therapist-d', title:`Objetivo ${i}`,
    description:'PRIVATE', lastNote:'PRIVATE', version:1, status:'active' });
  batch.set(db.doc('therapy_goals/g-archived'), {pacienteUid:'patient-b', terapiaId:'b-other',
    terapeutaId:'therapist-d', title:'Archivado', version:1, archived:true});
  batch.set(db.doc('therapy_goals/foreign'), {pacienteUid:'patient-c', terapiaId:'b-other',
    terapeutaId:'therapist-d', title:'Ajeno', version:1});
  await batch.commit();
  const call = (who, action, more={}) => httpCall(who, 'managePrivacy17Continuity', {action, therapyId:'b-active', ...more});
  const args = {previousTherapyId:'b-other'};
  const first = await call('B','goals',args);
  assert.equal(first.items.length, 49);
  assert.equal(first.items.some(x => x.title === 'Archivado'), false);
  const next = await call('B','goals',{...args,cursor:first.nextCursor});
  assert.ok(next.items.some(x => x.id === 'g54'));
  await assert.rejects(call('B','goals',{...args,cursor:'foreign'}));
  await db.doc('therapy_goals/g49').update({archived:true});
  const afterArchivedCursor = await call('B','goals',{...args,cursor:'g49'});
  assert.ok(afterArchivedCursor.items.some(x => x.id === 'g54'));
  assert.equal(afterArchivedCursor.items.some(x => x.id === 'g49'),false);
  await assert.rejects(call('C','goals',args));
  const pointer=db.doc('privacy_17_continuity/b-active');
  await pointer.set({patientUid:'patient-b',targetTherapistId:'therapist-a',previousTherapyId:'b-other',sections:['goals'],revision:1});
  assert.deepEqual((await call('A','read')).sections.goals, []);
  const base={...args,sections:['goals'],confirm:true};
  await assert.rejects(call('B','save',{...base,revision:1,goalSelections:[{id:'foreign',version:1}]}));
  await assert.rejects(call('B','save',{...base,revision:1,goalSelections:[{id:'g-archived',version:1}]}));
  await assert.rejects(call('B','save',{...base,revision:1,goalSelections:[{id:'g54',version:2}]}));
  await assert.rejects(call('D','read'));
  await assert.rejects(call('B','save',{...base,revision:1,goalSelections:[{id:'g54',version:1},{id:'g54',version:1}]}));
  await call('B','save',{...base,revision:1,goalSelections:[{id:'g54',version:1}]});
  assert.deepEqual((await call('A','read')).sections.goals,[{id:'g54',title:'Objetivo 54'}]);
  const login=await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=synthetic`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'professional-a@example.test',password,returnSecureToken:true})});
  const {idToken}=await login.json();
  const direct=await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/v1/projects/${process.env.GCLOUD_PROJECT}/databases/(default)/documents/therapy_goals/g54`,{headers:{authorization:`Bearer ${idToken}`}});
  assert.equal(direct.status,403);
  const saved=(await pointer.get()).data();
  assert.deepEqual(saved.goalSelections,[{id:'g54',version:1}]);
  assert.equal(JSON.stringify(saved).includes('Objetivo 54'),false);
  await db.doc('therapy_goals/g54').update({version:2});
  assert.deepEqual((await call('A','read')).sections.goals,[]);
  await assert.rejects(call('B','save',{...base,revision:1,goalSelections:[]}));
  await call('B','save',{...base,revision:2,goalSelections:[{id:'g54',version:2}]});
  await db.doc('therapy_goals/g54').update({archived:true});
  assert.deepEqual((await call('A','read')).sections.goals,[]);
  await call('B','save',{...base,sections:[],revision:3});
  assert.deepEqual((await call('A','read')).sections,{});
  await db.doc('privacy_17_patients/patient-b/affected/b-other').update({status:'revoked'});
  await assert.rejects(call('B','goals',args));
});
