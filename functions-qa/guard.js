const { HttpsError } = require("firebase-functions/v2/https");

const DEMO_PROJECT = "demo-lurems-qa-foundation";
const DATABASE = "lurems-qa";
const ROLES = new Set(["patient", "psychologist", "operator"]);
const SYNTHETIC_UID = /^qa-[a-z0-9][a-z0-9-]{0,59}$/;

function authorizeFoundation(request, env = process.env) {
  // Keep hosted invocation closed until database IAM, Rules and App Check are
  // provisioned and independently verified. No flag can bypass this boundary.
  if (env.LUREMS_QA_FOUNDATION_ENABLED !== "true" ||
      env.FUNCTIONS_EMULATOR !== "true" || env.GCLOUD_PROJECT !== DEMO_PROJECT ||
      (env.GOOGLE_CLOUD_PROJECT && env.GOOGLE_CLOUD_PROJECT !== DEMO_PROJECT) ||
      env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8189" ||
      env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9199") {
    throw new HttpsError("failed-precondition", "QA no está disponible en este entorno.");
  }

  const auth = request.auth;
  if (!auth) throw new HttpsError("unauthenticated", "Inicia sesión en QA.");
  const uid = auth.uid;
  const role = auth.token?.luremsQaRole;
  const deny = () => new HttpsError("permission-denied", "Cuenta QA no autorizada.");
  if (typeof uid !== "string" || !SYNTHETIC_UID.test(uid) ||
      auth.token?.email_verified !== true || !ROLES.has(role)) throw deny();

  let allowlist;
  try {
    allowlist = JSON.parse(env.LUREMS_QA_ALLOWLIST_JSON || "null");
  } catch {
    throw deny();
  }
  if (!allowlist || typeof allowlist !== "object" || Array.isArray(allowlist) ||
      Object.keys(allowlist).length > 20 ||
      Object.entries(allowlist).some(([id, value]) => !SYNTHETIC_UID.test(id) || !ROLES.has(value)) ||
      !Object.hasOwn(allowlist, uid) || allowlist[uid] !== role) throw deny();

  const data = request.data;
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      Object.keys(data).length !== 1 || !["status", "record"].includes(data.action)) {
    throw new HttpsError("invalid-argument", "Acción QA inválida.");
  }
  return { uid, role, action: data.action };
}

module.exports = { authorizeFoundation, DEMO_PROJECT, DATABASE };
