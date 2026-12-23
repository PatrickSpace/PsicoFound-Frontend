import { getUserRoles } from "./roles.js";
export const ADMIN_PORTAL_URL = "https://lurems-admin.web.app";
export const ADMIN_MOVED_PATH = "/administracion";
export function shouldRouteToAdmin(profile) {
  const roles=getUserRoles(profile);
  return roles.includes("admin")&&!roles.includes("patient")&&!roles.includes("psychologist");
}
