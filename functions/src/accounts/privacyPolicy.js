/* eslint-disable max-len */
function privacyPolicy(env = process.env) {
  try {
    const p = JSON.parse(env.PRIVACY_POLICY_JSON || "null");
    if (!p || !/^[\w.-]{1,80}$/.test(p.version) || !p.approvalReference ||
        !["approved", "synthetic"].includes(p.status) || !["delete", "disable", "retain"].includes(p.authentication) ||
        p.storage !== "not_used_verified" || !p.categories || typeof p.categories !== "object") return null;
    if (p.status === "synthetic" && !(env.FUNCTIONS_EMULATOR === "true" && /^demo-/.test(env.GCLOUD_PROJECT || ""))) return null;
    for (const rule of Object.values(p.categories)) {
      if (!["delete", "redact", "retain"].includes(rule.action) || !rule.basis ||
          !Number.isInteger(rule.minimumAgeDays) || rule.minimumAgeDays < 0) return null;
      if (rule.action === "redact" && (!Array.isArray(rule.removeFields) || !rule.removeFields.length ||
          rule.removeFields.some((f) => typeof f !== "string" || !/^[A-Za-z][A-Za-z0-9_]*$/.test(f)))) return null;
    }
    // The user's request and execution evidence remain available for follow-up.
    if (p.categories.account_requests?.action !== "retain") return null;
    return p;
  } catch (_) {
    return null;
  }
}
module.exports = {privacyPolicy};
