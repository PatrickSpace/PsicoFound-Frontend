const { HttpsError } = require("firebase-functions/v2/https");

const DEMO_PROJECT = "demo-lurems-qa-foundation";
const HOSTED_PROJECT = "psicosaas-3c819";
const DATABASE = "(default)";
const RECEIPTS = "qa_foundation_receipts";
const ROLES = new Set(["patient", "psychologist", "operator"]);
const SYNTHETIC_UID = /^qa-[a-z0-9][a-z0-9-]{0,59}$/;

function parseObject(value) {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function authorizeEnvironment(env) {
  const disabled = () => new HttpsError("failed-precondition", "QA no está disponible en este entorno.");
  if (env.LUREMS_QA_FOUNDATION_ENABLED !== "true") throw disabled();

  if (env.FUNCTIONS_EMULATOR === "true") {
    if (env.GCLOUD_PROJECT !== DEMO_PROJECT ||
        (env.GOOGLE_CLOUD_PROJECT && env.GOOGLE_CLOUD_PROJECT !== DEMO_PROJECT) ||
        env.FIRESTORE_EMULATOR_HOST !== "127.0.0.1:8189" ||
        env.FIREBASE_AUTH_EMULATOR_HOST !== "127.0.0.1:9199") throw disabled();
    return DEMO_PROJECT;
  }

  const project = parseObject(env.FIREBASE_CONFIG)?.projectId;
  if (env.LUREMS_QA_HOSTED_FOUNDATION_ENABLED !== "true" ||
      project !== HOSTED_PROJECT ||
      (env.GCLOUD_PROJECT && env.GCLOUD_PROJECT !== project) ||
      (env.GOOGLE_CLOUD_PROJECT && env.GOOGLE_CLOUD_PROJECT !== project) ||
      env.FIRESTORE_EMULATOR_HOST || env.FIREBASE_AUTH_EMULATOR_HOST ||
      !env.LUREMS_QA_HOSTED_APP_ID) throw disabled();
  return HOSTED_PROJECT;
}

function authorizeFoundation(request, env = process.env) {
  const projectId = authorizeEnvironment(env);
  const hosted = projectId === HOSTED_PROJECT;

  const auth = request.auth;
  if (!auth) throw new HttpsError("unauthenticated", "Inicia sesión en QA.");
  const uid = auth.uid;
  const role = auth.token?.luremsQaRole;
  const deny = () => new HttpsError("permission-denied", "Cuenta QA no autorizada.");
  if (typeof uid !== "string" || !SYNTHETIC_UID.test(uid) ||
      auth.token?.email_verified !== true || !ROLES.has(role)) throw deny();

  if (hosted && (request.app?.appId !== env.LUREMS_QA_HOSTED_APP_ID ||
      auth.token.luremsHostedQa !== true || auth.token.firebase?.tenant)) throw deny();

  const allowlist = parseObject(hosted ? env.LUREMS_QA_HOSTED_ALLOWLIST_JSON : env.LUREMS_QA_ALLOWLIST_JSON);
  if (!allowlist || Object.keys(allowlist).length > 20 ||
      !Object.hasOwn(allowlist, uid)) throw deny();

  for (const [id, entry] of Object.entries(allowlist)) {
    const valid = hosted
      ? entry && Object.keys(entry).length === 2 && ROLES.has(entry.role) &&
        typeof entry.email === "string" && /^[^\s@]+@[^\s@]+$/.test(entry.email)
      : ROLES.has(entry);
    if (!SYNTHETIC_UID.test(id) || !valid) throw deny();
  }
  const entry = allowlist[uid];
  if (hosted ? entry.role !== role || entry.email !== auth.token.email : entry !== role) throw deny();

  const data = request.data;
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      Object.keys(data).length !== 1 || !["status", "record"].includes(data.action)) {
    throw new HttpsError("invalid-argument", "Acción QA inválida.");
  }
  return { uid, role, action: data.action, projectId };
}

module.exports = { authorizeFoundation, DEMO_PROJECT, HOSTED_PROJECT, DATABASE, RECEIPTS };
