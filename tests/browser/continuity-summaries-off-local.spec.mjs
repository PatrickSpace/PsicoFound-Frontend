import {test,expect} from '@playwright/test';
import {password} from '../helpers/followup-fixtures.mjs';
test('summaries flag off keeps section-based interface',async({page})=>{
 if (!/^demo-/.test(process.env.GCLOUD_PROJECT||'')) throw new Error('Solo proyecto demo');
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.addInitScript(()=>localStorage.setItem('psicofound-active-mode','patient'));
 await page.goto('/login');await page.getByRole('textbox',{name:'Correo',exact:true}).fill('patient-b@example.test');
 await page.getByRole('textbox',{name:'Contraseña',exact:true}).fill(password);await page.getByRole('button',{name:'Iniciar Sesión',exact:true}).click();await expect(page).not.toHaveURL(/login/);
 await page.goto('/terapiadetail?id=b-active&contextMode=patient');
 await expect(page.getByRole('checkbox',{name:'Resúmenes compartidos de sesión'})).toBeVisible();
 await expect(page.getByRole('region',{name:'Resúmenes disponibles'})).toHaveCount(0);
});
