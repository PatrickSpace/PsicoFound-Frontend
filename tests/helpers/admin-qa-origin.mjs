// Admin is a separate frontend now. Cross-app browser tests run only against
// an explicitly supplied local Admin dev server connected to demo emulators.
const raw=process.env.LUREMS_ADMIN_QA_ORIGIN;
export const adminQaOrigin=raw?new URL(raw):null;
if(adminQaOrigin&&(!["127.0.0.1","localhost"].includes(adminQaOrigin.hostname)||adminQaOrigin.protocol!=="http:"))throw new Error("Admin QA requires a local HTTP origin, never production.");
export const adminQaUrl=(path="/")=>new URL(path,adminQaOrigin).href;
export async function adminLogin(page,uid,password,path="/admin/usuarios") {
 await page.goto(adminQaUrl(path));
 await page.locator("#email").fill(`${uid}@example.test`);
 await page.locator("#password").fill(password);
 await page.getByRole("button",{name:"Iniciar sesión",exact:true}).click();
 await page.locator(".admin-sidebar, .admin-error").first().waitFor({state:"visible"});
}
export async function adminSwitch(page,uid,password) {
 const account=page.locator(".admin-account-button");
 if(await account.isVisible())await account.click();
 await page.getByRole("button",{name:"Cerrar sesión",exact:true}).click();
 await page.locator("#email").fill(`${uid}@example.test`);
 await page.locator("#password").fill(password);
 await page.getByRole("button",{name:"Iniciar sesión",exact:true}).click();
 await page.locator(".admin-sidebar, .admin-error").first().waitFor({state:"visible"});
}
