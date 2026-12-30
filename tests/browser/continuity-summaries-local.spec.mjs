import {test, expect} from '@playwright/test';
import {seedPrivacy17} from '../helpers/privacy17-fixtures.mjs';
import {adminApps,adminFirestore} from '../helpers/admin-sdk.mjs';
import {accounts,password} from '../helpers/followup-fixtures.mjs';
test('explicit summaries through continuity screen', async ({page,browser}) => {
  if (!/^demo-/.test(process.env.GCLOUD_PROJECT || '') || !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') || !process.env.QA_ISOLATION_TOKEN) throw new Error('Se requiere emulador aislado.');
  const app=adminApps.getApps()[0] || adminApps.initializeApp({projectId:process.env.GCLOUD_PROJECT});
  const db=adminFirestore.getFirestore(app);
  expect((await db.doc('qa_isolation_guard/owner').get()).get('token')).toBe(process.env.QA_ISOLATION_TOKEN);
  await seedPrivacy17();
  await db.doc('privacy_17_patients/patient-b/affected/b-other').set({status:'eligible_for_matching'});
  const batch=db.batch();
  for(let i=0;i<55;i++) batch.set(db.doc('citas/g'+String(i).padStart(2,'0')),{pacienteUid:'patient-b',terapiaId:'b-other',terapeutaId:'therapist-d',sessionSummary:'Resumen sintético '+i,version:1,estado:'realizada',lastNote:'NOTA NO COMPARTIDA'});
  await batch.commit();
  async function login(p,who,mode){await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());await p.addInitScript(m=>localStorage.setItem('psicofound-active-mode',m),mode);await p.goto('/login');await p.getByRole('textbox',{name:'Correo',exact:true}).fill(accounts[who].uid+'@example.test');await p.getByRole('textbox',{name:'Contraseña',exact:true}).fill(password);await p.getByRole('button',{name:'Iniciar Sesión',exact:true}).click();await expect(p).not.toHaveURL(/login/);}
  await login(page,'B','patient');await page.goto('/terapiadetail?id=b-active&contextMode=patient');
  await page.getByRole('combobox',{name:'Terapia anterior'}).locator('..').click();await page.getByRole('option',{name:'Profesional D'}).click();
  await page.getByRole('checkbox',{name:'Resúmenes compartidos de sesión'}).check();
  await page.getByRole('checkbox',{name:'Resumen sintético 0',exact:true}).check();
  await page.getByRole('button',{name:'Siguiente',exact:true}).click();
  await page.getByRole('checkbox',{name:'Resumen sintético 54',exact:true}).check();
  await expect(page.getByText('2 de 50 resúmenes seleccionados.')).toBeVisible();
  await page.getByRole('button',{name:'Anterior',exact:true}).click();
  await expect(page.getByRole('checkbox',{name:'Resumen sintético 0',exact:true})).toBeChecked();
  await page.getByRole('button',{name:'Revisar permiso'}).click();await page.getByRole('button',{name:'Confirmar permisos'}).click();await expect(page.getByText('Permisos guardados.')).toBeVisible();
  const pro=await browser.newPage();try {await login(pro,'A','psychologist');await pro.goto('/terapiadetail?id=b-active&contextMode=psychologist');await expect(pro.getByText('Resumen sintético 54',{exact:true})).toBeVisible();await expect(pro.getByText('Resumen sintético 1',{exact:true})).toHaveCount(0);await expect(pro.getByText('NOTA NO COMPARTIDA')).toHaveCount(0);await page.getByRole('button',{name:'Retirar acceso'}).click();await expect(page.getByText('El nuevo profesional no tiene acceso al antecedente.')).toBeVisible();await pro.reload();await expect(pro.getByText('Resumen sintético 54',{exact:true})).toHaveCount(0);}finally{await pro.close();}
});
