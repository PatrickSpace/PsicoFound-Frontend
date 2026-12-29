import {test,expect} from '@playwright/test';
import {seedPrivacy17} from '../helpers/privacy17-fixtures.mjs';
import {adminApps,adminFirestore} from '../helpers/admin-sdk.mjs';
import {httpCall} from '../helpers/patient-http.mjs';
import {accounts,password} from '../helpers/followup-fixtures.mjs';
test('granular continuity patient and professional',async({page,browser})=>{
 if (!/^demo-/.test(process.env.GCLOUD_PROJECT || '') || !/^127\.0\.0\.1:[0-9]+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '') || !process.env.QA_ISOLATION_TOKEN) throw new Error('Se requiere emulador aislado.');
 const app=adminApps.getApps()[0] || adminApps.initializeApp({projectId:process.env.GCLOUD_PROJECT});
 const guard=await adminFirestore.getFirestore(app).doc('qa_isolation_guard/owner').get();
 expect(guard.get('token')).toBe(process.env.QA_ISOLATION_TOKEN);
 const db=adminFirestore.getFirestore(await seedPrivacy17());
 await db.doc('privacy_17_patients/patient-b/affected/b-other').set({status:'eligible_for_matching'});
 await db.doc('therapy_diary_entries/one').set({pacienteUid:'patient-b',terapiaId:'b-other',terapeutaId:'therapist-d',emotions:[{mood:'Sereno QA',intensity:3}],note:'NO MOSTRAR',createdAt:adminFirestore.Timestamp.now()});
 await db.doc('therapy_diary_entries/archived').set({pacienteUid:'patient-b',terapiaId:'b-other',terapeutaId:'therapist-d',emotions:[{mood:'Archivado QA',intensity:3}],archived:true});
 const login=async(p,who,mode)=>{await p.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());await p.addInitScript(m=>localStorage.setItem('psicofound-active-mode',m),mode);await p.goto('/login');await p.getByRole('textbox',{name:'Correo',exact:true}).fill(accounts[who].uid+'@example.test');await p.getByRole('textbox',{name:'Contraseña',exact:true}).fill(password);await p.getByRole('button',{name:'Iniciar Sesión',exact:true}).click();await expect(p).not.toHaveURL(/login/);};
 await expect(httpCall('X','managePrivacy17Continuity',{action:'entries',therapyId:'b-active',previousTherapyId:'b-other'})).rejects.toMatchObject({code:'permission-denied'});
 await login(page,'B','patient');await page.goto('/terapiadetail?id=b-active&contextMode=patient');
 await page.getByRole('combobox',{name:'Terapia anterior'}).locator('..').click();await page.getByRole('option',{name:'Profesional D'}).click();
 await page.getByRole('checkbox',{name:'Diario emocional'}).check();
 const entry=page.getByRole('checkbox',{name:/Sereno QA/});await expect(entry).toBeVisible();await expect(entry).not.toBeChecked();
 await expect(page.getByText('Archivado QA')).toHaveCount(0);await entry.check();
 await page.getByRole('button',{name:'Revisar permiso'}).click();await page.getByRole('button',{name:'Confirmar permisos'}).click();await expect(page.getByText('Permisos guardados.')).toBeVisible();
 const pro=await browser.newPage();try{await login(pro,'A','psychologist');await pro.goto('/terapiadetail?id=b-active&contextMode=psychologist');await expect(pro.getByText(/Sereno QA/)).toBeVisible();await expect(pro.getByText('NO MOSTRAR')).toHaveCount(0);await page.getByRole('button',{name:'Retirar acceso'}).click();await expect(page.getByText('El nuevo profesional no tiene acceso al antecedente.')).toBeVisible();await pro.reload();await expect(pro.getByText(/Sereno QA/)).toHaveCount(0);}finally{await pro.close();}
});
