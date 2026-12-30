import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {seedPrivacy17} from './helpers/privacy17-fixtures.mjs';
import {adminApps, adminFirestore} from './helpers/admin-sdk.mjs';
import {httpCall} from './helpers/patient-http.mjs';
const require = createRequire(import.meta.url);
const {applySessionBudget} = require('../functions/src/lumis/sessionBudget');

test('definitive callable uses synthetic ledger and respects consent', async () => {
  assert.equal(process.env.GCLOUD_PROJECT, 'demo-lurems-followup');
  const app = await seedPrivacy17({currentShared:false});
  const db = adminFirestore.getFirestore(app);
  const call = (action, data = {}, who = 'B') => httpCall(who,
      'manageEmotionalDiaryAi', {therapyId:'b-active', action, ...data});
  const consent = (action, revision) => httpCall('B', 'manageAiContextConsent28',
      {therapyId:'b-active', action, revision, confirm:action === 'grant'});
  try {
    await assert.rejects(call('resume'), {code:'permission-denied'});
    await consent('grant', 0);
    await assert.rejects(call('resume', {}, 'C'), {code:'permission-denied'});
    const state = await call('resume');
    const draft = await call('create', {generation:state.generation,
      consentRevision:state.consentRevision, operationId:'demo-start-0001'});
    const turn = {draftId:draft.draftId, version:0,
      operationId:'demo-message-001', text:'Ejemplo sintético'};
    await assert.rejects(call('append', turn), {code:'failed-precondition'});
    assert.equal((await db.collection('lumis_usage_qa').get()).size, 0);
    await db.doc('citas/demo-session').set({pacienteUid:'patient-b',
      terapiaId:'b-active', estado:'confirmada', paymentStatus:'confirmed'});
    await applySessionBudget(app, {therapyId:'b-active', sessionId:'demo-session',
      kind:'confirmed', confirmationOrder:1});
    const saved = await call('append', turn);
    assert.equal(saved.state, 'saved');
    assert.deepEqual(await call('append', turn), saved);
    const qaReplay = await httpCall('B', 'manageAiDraft28',
        {therapyId:'b-active', action:'append', ...turn});
    assert.deepEqual(qaReplay, saved);
    const rows = await db.collection('lumis_usage_qa').get();
    assert.equal(rows.size, 1);
    assert.equal(rows.docs[0].get('status'), 'settled');
    await consent('revoke', 1);
    await assert.rejects(call('resume'), {code:'permission-denied'});
    assert.equal((await db.collection('lumis_usage_qa').get()).size, 1);
  } finally { await adminApps.deleteApp(app); }
});
