const {getApp} = require("firebase-admin/app");
const {FieldValue} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {
  localAiContext28Enabled, storedTherapyAccess, withAiRecordAuthority28QA,
} = require("./aiContext28");
const {requireActiveAuth} = require("./aiConsumer28");
const {manualDiaryEnabled} = require("./manualDiary");

function localCrisisAlerts28Enabled(env = process.env) {
  return env.ENABLE_AI_DRAFT_ALERTS_28_QA === "true" &&
    env.ENABLE_AI_DRAFT_CRISIS_28_QA === "true" &&
    env.ENABLE_AI_DRAFT_28_QA === "true" &&
    env.ENABLE_AI_CONSUMER_28_QA === "true" &&
    env.ENABLE_NOTIFICATION_CENTER_30_QA === "true" &&
    localAiContext28Enabled(env);
}

function consentRef(db, therapyId) {
  return db.doc(`therapy_ai_alert_consents_qa/${therapyId}`);
}

function enabled(row, ctx) {
  return row.enabled === true && row.link === ctx.link &&
    row.accessVersion === ctx.accessVersion &&
    Number.isSafeInteger(row.revision) && row.revision > 0;
}

async function readCrisisAlertRevision28({db, tx, ctx}) {
  if (!localCrisisAlerts28Enabled()) return null;
  const row = (await tx.get(consentRef(db, ctx.therapyId))).data() || {};
  return enabled(row, ctx) ? row.revision : null;
}

async function canAccessCrisisNotice28(tx, db, uid, notice) {
  if (notice?.crisisAlert !== true) return true;
  if (!localCrisisAlerts28Enabled() ||
      !Number.isSafeInteger(notice.alertRevision) || notice.alertRevision < 1 ||
      !notice.reviewScope || !await manualDiaryEnabled(db, tx)) {
    return false;
  }
  try {
    const ctx = await storedTherapyAccess(
        db, tx, notice.reviewScope.therapyId, uid, "psychologist",
    );
    return ctx.terapeutaId === notice.reviewScope.therapistId &&
      await readCrisisAlertRevision28({db, tx, ctx}) === notice.alertRevision;
  } catch (error) {
    if (error instanceof HttpsError && error.code === "permission-denied") {
      return false;
    }
    throw error;
  }
}

async function manageCrisisAlertConsent28(request, app = getApp()) {
  if (!localCrisisAlerts28Enabled()) {
    throw new HttpsError("failed-precondition", "Avisos solo en QA local.");
  }
  if (!request.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  await requireActiveAuth(app, request.auth.uid);
  const {therapyId, action, revision, confirm} = request.data || {};
  const status = action === "status";
  const grant = action === "grant";
  const keys = status ? ["therapyId", "action"] :
    ["therapyId", "action", "revision", ...(grant ? ["confirm"] : [])];
  if (Object.keys(request.data || {}).some((key) => !keys.includes(key)) ||
      (!status && !grant && action !== "revoke") ||
      (!status && (!Number.isSafeInteger(revision) || revision < 0)) ||
      (grant && confirm !== true)) {
    throw new HttpsError("invalid-argument", "Revisa el permiso de avisos.");
  }
  return withAiRecordAuthority28QA(app, request, therapyId, "patient",
      async ({db, tx, ctx}) => {
        const ref = consentRef(db, ctx.therapyId);
        const row = (await tx.get(ref)).data() || {};
        const current = {
          enabled: enabled(row, ctx), revision: row.revision ?? 0,
        };
        if (status) return current;
        if (revision !== current.revision) {
          throw new HttpsError("aborted", "El permiso de avisos cambió.");
        }
        if (grant ? current.enabled : row.enabled !== true) return current;
        const next = {enabled: grant, revision: current.revision + 1};
        tx.set(ref, {...next, link: ctx.link, accessVersion: ctx.accessVersion,
          updatedAt: FieldValue.serverTimestamp()});
        return next;
      },
  );
}

module.exports = {
  localCrisisAlerts28Enabled, manageCrisisAlertConsent28,
  canAccessCrisisNotice28, readCrisisAlertRevision28,
};
