import {test,expect} from '@playwright/test';
import {seedPrivacy17} from '../helpers/privacy17-fixtures.mjs';
import {adminApps,adminFirestore} from '../helpers/admin-sdk.mjs';
import {accounts,password} from '../helpers/followup-fixtures.mjs';
test('legacy continuity without granular selector',async({page})=>{
 if (!/^demo-/.test(process.env.GCLOUD_PROJECT || '') || !/^127\.0\.0\.1:[0-9]+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') || !process.env.QA_ISOLATION_TOKEN) throw new Error('Se requiere emulador aislado.');
 const app=adminApps.getApps()[0] || adminApps.initializeApp({projectId:process.env.GCLOUD_PROJECT});
 const guard=await adminFirestore.getFirestore(app).doc('qa_isolation_guard/owner').get();
 expect(guard.get('token')).toBe(process.env.QA_ISOLATION_TOKEN);
 const db=adminFirestore.getFirestore(await seedPrivacy17());
 await db.doc('privacy_17_patients/patient-b/affected/b-other').set({status:'eligible_for_matching'});
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.goto('/login');await page.getByRole('textbox',{name:'Correo',exact:true}).fill(accounts.B.uid+'@example.test');await page.getByRole('textbox',{name:'Contraseña',exact:true}).fill(password);await page.getByRole('button',{name:'Iniciar Sesión',exact:true}).click();await expect(page).not.toHaveURL(/login/);
 await page.goto('/terapiadetail?id=b-active&contextMode=patient');
 await page.getByRole('combobox',{name:'Terapia anterior'}).locator('..').click();await page.getByRole('option',{name:'Profesional D'}).click();
 await page.getByRole('checkbox',{name:'Diario emocional'}).check();await expect(page.getByRole('region',{name:'Fichas del diario'})).toHaveCount(0);
 await page.getByRole('button',{name:'Revisar permiso'}).click();await page.getByRole('button',{name:'Confirmar permisos'}).click();await expect(page.getByText('Permisos guardados.')).toBeVisible();
});
