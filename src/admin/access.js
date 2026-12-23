import { getUserRoles } from "../utils/roles.js";
export function canAccessAdmin(user, profile) {
  return Boolean(user?.uid && user.emailVerified === true && profile &&
    profile.accountStatus !== "suspended" && getUserRoles(profile).includes("admin"));
}
