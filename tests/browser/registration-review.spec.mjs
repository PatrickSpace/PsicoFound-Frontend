import { test, expect } from '@playwright/test';
import { adminFirestore, adminAuth } from '../helpers/admin-sdk.mjs';
import { seedPatient, httpCall } from '../helpers/patient-http.mjs';
import { password } from '../helpers/followup-fixtures.mjs';
import queue from '../../functions/src/onboarding/reviewEmail/queue.js';
import transport from '../../functions/src/onboarding/reviewEmail/transport.js';

let db, authAdmin;
const reviewPath = "/onboarding?revision=profesional";
const switchButton = page => page.getByRole("button", {name: "Usar otra cuenta", exact: true});
const professionalApplication = {
  professionalName: 'Profesional C sintético', licenseNumber: 'QA-SINTETICA', country: 'Perú',
  professionalSummary: 'Resumen profesional sintético para comprobación funcional.',
  specialties: ['Ansiedad'], approaches: ['Humanista'], modalities: ['Remoto'],
};

test.beforeEach(async ({ context }) => {
  const app = await seedPatient();
  db = adminFirestore.getFirestore(app);
  authAdmin = adminAuth.getAuth(app);
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
});

async function login(page, uid, from = '/login') {
  if (from) await page.goto(from);
  await page.getByRole('textbox', { name: 'Correo', exact: true }).fill(`${uid}@example.test`);
  await page.getByRole('textbox', { name: 'Contraseña', exact: true }).fill(password);
  await page.getByRole('button', { name: 'Iniciar Sesión', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function secondSession(browser, uid, expectedPath, heading) {
  const context = await browser.newContext();
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
  const page = await context.newPage();
  await login(page, uid);
  await expect(page).toHaveURL(expectedPath);
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  await context.close();
}

async function capture(page, info, name) {
  await page.screenshot({ path: info.outputPath(name), fullPage: true, animations: 'disabled' });
}

test('REG-REVIEW patient incomplete resumes in a fresh session and can switch accounts', async ({ page, browser }, info) => {
  await db.doc('users/patient-c').update({ registrationIntent: 'patient', onboardingStatus: 'pending', patientOnboardingStatus: 'pending' });
  await login(page, 'patient-c');
  await expect(page).toHaveURL(/\/onboarding\/paciente$/);
  await expect(page.getByRole('heading', { name: 'Cuéntanos lo esencial sobre ti', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Nombre completo' })).toHaveValue('Paciente C');
  await expect(switchButton(page)).toBeVisible();
  await switchButton(page).focus();
  await expect(switchButton(page)).toBeFocused();
  await switchButton(page).press('Enter');
  await expect(page).toHaveURL(/\/login$/);
  await capture(page, info, 'patient-onboarding-account-switch.png');
  await secondSession(browser, 'patient-c', /\/onboarding\/paciente$/, 'Cuéntanos lo esencial sobre ti');
});

test('REG-REVIEW professional incomplete resumes in a fresh session and can switch accounts', async ({ page, browser }, info) => {
  await db.doc('users/patient-c').update({ registrationIntent: 'psychologist', onboardingStatus: 'pending', professionalAccessStatus: 'draft' });
  await login(page, 'patient-c');
  await expect(page).toHaveURL(/\/onboarding\/psicologo$/);
  await expect(page.getByRole('heading', { name: 'Completa tu solicitud profesional', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Nombre profesional' })).toHaveValue('Paciente C');
  await expect(switchButton(page)).toBeVisible();
  await switchButton(page).focus();
  await expect(switchButton(page)).toBeFocused();
  await switchButton(page).press('Enter');
  await expect(page).toHaveURL(/\/login$/);
  await capture(page, info, 'professional-onboarding-account-switch.png');
  await secondSession(browser, 'patient-c', /\/onboarding\/psicologo$/, 'Completa tu solicitud profesional');
});

test('REG-REVIEW pending application blocks professional access and editing and can switch accounts', async ({ page, browser }, info) => {
  await httpCall('C', 'submitPsychologistApplication', professionalApplication);
  await login(page, 'patient-c');
  await expect(page).toHaveURL(/\/onboarding\/psicologo\/pendiente$/);
  await expect(page.getByRole('heading', { name: 'Tu solicitud está en revisión', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Editar solicitud/i })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Editar solicitud/i })).toHaveCount(0);
  await expect(switchButton(page)).toBeVisible();
  await switchButton(page).click();
  await expect(page).toHaveURL(/\/login$/);
  await login(page, 'patient-c', null);
  await capture(page, info, 'pending-professional-account-switch.png');
  await page.goto('/onboarding/psicologo');
  await expect(page).toHaveURL(/\/onboarding\/psicologo\/pendiente$/);
  await page.goto('/psicologo/sesiones');
  await expect(page).not.toHaveURL(/\/psicologo\/sesiones/);
  await expect(httpCall('C', 'getProfessionalSetup', {})).rejects.toMatchObject({ code: 'permission-denied' });
  await expect(httpCall('C', 'submitPsychologistApplication', professionalApplication)).rejects.toMatchObject({ code: 'failed-precondition' });
  expect((await db.doc('users/patient-c').get()).data().roles).toEqual(['patient']);
  await secondSession(browser, 'patient-c', /\/onboarding\/psicologo\/pendiente$/, 'Tu solicitud está en revisión');
});

test('REG-REVIEW rejected applicant corrects persisted fields and resubmits as a new pending application', async ({ page }, info) => {
  const first = await httpCall('C', 'submitPsychologistApplication', professionalApplication);
  await expect(httpCall('review-admin', 'reviewPsychologistApplication', { requestId: first.request.id, action: 'observe' }))
    .rejects.toMatchObject({ code: 'invalid-argument' });
  await httpCall('review-admin', 'reviewPsychologistApplication', {
    requestId: first.request.id, action: 'reject', rejectionReason: 'Completa el resumen con información sintética.',
  });
  const rejectedLink = await deliveredLink(first.request.id);
  await login(page, 'patient-c', rejectedLink);
  await continueReview(page);
  await expect(page).toHaveURL(/\/onboarding\/psicologo$/);
  await expect(page.getByText('Completa el resumen con información sintética.', { exact: false })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Nombre profesional' })).toHaveValue(professionalApplication.professionalName);
  const revised = 'Resumen profesional corregido y sintético para una nueva revisión.';
  await page.getByRole('textbox', { name: 'Resumen profesional' }).fill(revised);
  await page.getByRole('checkbox', { name: /Declaro que la información/ }).check();
  await page.getByRole('button', { name: 'Enviar solicitud', exact: true }).click();
  await expect(page).toHaveURL(/\/onboarding\/psicologo\/pendiente$/);
  const requests = await db.collection('psychologist_requests').where('userUid', '==', 'patient-c').get();
  expect(requests.size).toBe(2);
  expect((await db.doc(`psychologist_requests/${first.request.id}`).get()).data().status).toBe('rejected');
  const latest = requests.docs.find(item => item.data().status === 'pending');
  expect(latest.data().professionalSummary).toBe(revised);
  const user = (await db.doc('users/patient-c').get()).data();
  expect(user.latestPsychologistRequestId).toBe(latest.id);
  expect(user.roles).toEqual(['patient']);
  await capture(page, info, 'rejected-corrected-resubmitted.png');
  await page.goto('/psicologo/sesiones');
  await expect(page).not.toHaveURL(/psicologo\/sesiones$/);
  await httpCall('review-admin','reviewPsychologistApplication',{requestId:latest.id,action:'approve'});
  await page.goto(await deliveredLink(latest.id));
  await continueReview(page);
  await expect(page).toHaveURL(/psicologo\/sesiones$/);
});

async function deliveredLink(requestId) {
  const { send } = transport.createFakeTransport();
  await queue.createReviewEmailWorker({db, getUser: uid => authAdmin.getUser(uid),
    from: 'Lurems <review@example.test>', origin: 'https://app.lurems.lat', send,
  }).drain({intervalMs:0});
  const snapshot = await db.collection(queue.collectionName).where('requestId','==',requestId).get();
  expect(snapshot.size).toBe(1);
  const event = snapshot.docs[0].data();
  expect(event.status).toBe('accepted');
  const url = event.payload.text.match(/https:\/\/app\.lurems\.lat\/[^\s]+/)[0];
  const {pathname, search} = new URL(url);
  return pathname + search;
}

async function continueReview(page) {
  await expect(page).toHaveURL(/revision=profesional$/);
  await page.getByRole('link', {name:'Continuar con esta cuenta'}).click();
}

async function useAnotherAccount(page) {
  await switchButton(page).click();
  await expect(page).toHaveURL(/\/login$/);
}

test('REG-REVIEW account switch ignores a second activation and can retry Auth failure', async ({page}) => {
  await db.doc('users/patient-c').update({registrationIntent:'patient',onboardingStatus:'pending',patientOnboardingStatus:'pending'});
  await login(page,'patient-c');
  await expect(switchButton(page)).toBeVisible();
  await page.evaluate(async () => {
    const {auth} = await import(new URL('/src/plugins/Firebase/firebase.js', location.origin).href);
    const original = auth.signOut.bind(auth);
    window.signOutCalls = 0;
    auth.signOut = async () => {
      window.signOutCalls++;
      if (window.signOutCalls === 1) {
        await new Promise(resolve => {window.failSignOut = resolve;});
        throw new Error('Synthetic sign-out failure');
      }
      return original();
    };
  });
  await switchButton(page).dispatchEvent('click');
  await switchButton(page).dispatchEvent('click', {}, {timeout:500});
  await expect(switchButton(page)).toBeDisabled();
  await expect.poll(() => page.evaluate(() => window.signOutCalls)).toBe(1);
  await page.evaluate(() => window.failSignOut());
  await expect(page.getByText('No pudimos cerrar la sesión. Intenta nuevamente.')).toBeVisible();
  await expect(page.getByRole('textbox',{name:'Nombre completo'})).toHaveValue('Paciente C');
  await useAnotherAccount(page);
});

test('REG-REVIEW patient, professional, missing profile and unverified users resume by UID', async ({page}) => {
  await db.doc('users/patient-b').update({registrationIntent:'patient',onboardingStatus:'pending',patientOnboardingStatus:'pending'});
  await httpCall('C','submitPsychologistApplication',professionalApplication);
  const noProfile = 'register-no-profile';
  const unverified = 'register-unverified';
  for (const uid of [noProfile,unverified]) {
    try {
      await authAdmin.createUser({uid,email:`${uid}@example.test`,password,emailVerified:uid===noProfile});
    } catch (error) {
      if (error.code !== 'auth/uid-already-exists') throw error;
    }
  }
  await login(page,'patient-b');
  await expect(page.getByRole('textbox',{name:'Nombre completo'})).toHaveValue('Paciente B');
  await page.getByRole('textbox',{name:'Nombre completo'}).fill('Borrador local');
  await page.evaluate(() => {
    sessionStorage.setItem('lurems-registration-intent:patient-b','psychologist');
    sessionStorage.setItem('lurems-registration-intent','psychologist');
  });
  await useAnotherAccount(page);
  await login(page,'patient-c',null);
  await expect(page).toHaveURL(/psicologo\/pendiente$/);
  await useAnotherAccount(page);
  await login(page,noProfile,null);
  await expect(page).toHaveURL(/registro/);
  const choice = page.getByRole('checkbox',{name:'Quiero registrarme como profesional'});
  await expect(choice).toBeVisible();
  await expect(choice).not.toBeChecked();
  await useAnotherAccount(page);
  await login(page,unverified,null);
  await expect(page).toHaveURL(/verificar-correo/);
  await useAnotherAccount(page);
  await login(page,'patient-b',null);
  await expect(page.getByRole('textbox',{name:'Nombre completo'})).toHaveValue('Paciente B');
});

test('REG-REVIEW delayed professional write stays on its UID after switching and cross-tab sign-out', async ({page,context}) => {
  await db.doc('users/patient-b').update({registrationIntent:'patient',onboardingStatus:'pending',patientOnboardingStatus:'pending'});
  const first = await httpCall('C','submitPsychologistApplication',professionalApplication);
  await httpCall('review-admin','reviewPsychologistApplication',{requestId:first.request.id,action:'reject',rejectionReason:'Completa el resumen'});
  await login(page,'patient-c');
  const otherTab = await context.newPage();
  await otherTab.goto('/onboarding/psicologo');
  await expect(switchButton(otherTab)).toBeVisible();
  const responseHeld = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route('**/submitPsychologistApplication', async route => {
    const response = await route.fetch();
    responseHeld.resolve(response.ok());
    await release.promise;
    await route.fulfill({response}).catch(() => {});
  });
  await page.getByRole('textbox',{name:'Resumen profesional'}).fill('Cambio persistido de la cuenta C');
  await page.getByRole('checkbox',{name:/Declaro que la información/}).check();
  await page.getByRole('button',{name:'Enviar solicitud',exact:true}).click();
  expect(await responseHeld.promise).toBe(true);
  try {
    await useAnotherAccount(otherTab);
    await expect(page).toHaveURL(/\/login$/);
    await login(page,'patient-b',null);
    await expect(page.getByRole('textbox',{name:'Nombre completo'})).toHaveValue('Paciente B');
    await page.goBack();
    await expect(page).not.toHaveURL(/psicologo/);
  } finally {
    release.resolve();
  }
  const current = (await db.doc('users/patient-c').get()).data();
  expect(current.professionalAccessStatus).toBe('pending');
  expect((await db.doc(`psychologist_requests/${current.latestPsychologistRequestId}`).get()).data().professionalSummary)
    .toBe('Cambio persistido de la cuenta C');
  expect((await db.doc('users/patient-b').get()).data().professionalAccessStatus).not.toBe('pending');
});

test('REG-REVIEW email entry offers a safe switch and resolves the current owner state for old links', async ({page}) => {
  const {request} = await httpCall('C','submitPsychologistApplication',professionalApplication);
  await httpCall('review-admin','reviewPsychologistApplication',{requestId:request.id,action:'reject',rejectionReason:'Motivo privado sintético'});
  const rejectLink = await deliveredLink(request.id);
  expect(rejectLink).toBe(reviewPath);
  await login(page,'patient-b',rejectLink);
  await expect(page.getByText('patient-b@example.test')).toBeVisible();
  await expect(page.getByText('Motivo privado sintético')).toHaveCount(0);
  await continueReview(page);
  await expect(page).toHaveURL(/dashboard$/);
  await useAnotherAccountFromReview(page,rejectLink);
  await login(page,'patient-c',rejectLink);
  await continueReview(page);
  await expect(page.getByText(/Motivo privado sintético/)).toBeVisible();
  const second = await httpCall('C','submitPsychologistApplication',professionalApplication);
  await page.goto(rejectLink);
  await continueReview(page);
  await expect(page).toHaveURL(/psicologo\/pendiente$/);
  await httpCall('review-admin','reviewPsychologistApplication',{requestId:second.request.id,action:'approve'});
  const approveLink = await deliveredLink(second.request.id);
  await page.goto(approveLink);
  await continueReview(page);
  await expect(page).toHaveURL(/psicologo\/sesiones$/);
  await useAnotherAccountFromReview(page,approveLink);
  await login(page,'patient-c',approveLink);
  await continueReview(page);
  await expect(page).toHaveURL(/psicologo\/sesiones$/);
});

async function useAnotherAccountFromReview(page, link) {
  await page.goto(link);
  await useAnotherAccount(page);
}

test('REG-REVIEW delayed status of the former professional cannot reroute the current patient', async ({page}) => {
  await db.doc('users/patient-b').update({registrationIntent:'patient',onboardingStatus:'pending',patientOnboardingStatus:'pending'});
  const {request} = await httpCall('C','submitPsychologistApplication',professionalApplication);
  await page.route(/\/src\/services\/psychologistRequestService\.js(?:\?|$)/, async route => {
    const response = await route.fetch();
    const original = await response.text();
    const statement = 'return sortRequestsByCreatedAt(requests)[0] || null;';
    expect(original).toContain(statement);
    const body = original.replace(statement, `
      const latest = sortRequestsByCreatedAt(requests)[0] || null;
      if (window.holdReviewStatus) {
        window.heldReviewStatus = latest?.status;
        await new Promise(resolve => { window.releaseReviewStatus = resolve; });
        window.resumedReviewStatus = true;
      }
      return latest;
    `);
    await route.fulfill({response,body});
  });
  await login(page,'patient-c');
  await expect(page).toHaveURL(/psicologo\/pendiente$/);
  await httpCall('review-admin','reviewPsychologistApplication',{requestId:request.id,action:'approve'});
  await page.evaluate(() => {window.holdReviewStatus = true;});
  await page.getByRole('button',{name:'Revisar estado'}).click();
  await expect.poll(() => page.evaluate(() => window.heldReviewStatus)).toBe('approved');
  await useAnotherAccount(page);
  await login(page,'patient-b',null);
  await page.evaluate(() => window.releaseReviewStatus());
  await expect.poll(() => page.evaluate(() => window.resumedReviewStatus)).toBe(true);
  await expect(page).toHaveURL(/onboarding\/paciente$/);
  await expect(page.getByRole('textbox',{name:'Nombre completo'})).toHaveValue('Paciente B');
});
