const {FieldPath, getFirestore, Timestamp} =
  require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {currentDraftAuthority28QA} = require("./aiContext28");
const {localAiDraft28Enabled} = require("./aiDraft28");
const {archiveDraft, draftCollection} = require("./aiDraftStorage28");
const {manualDiaryEnabled} = require("./manualDiary");

const metadata = ["id", "generation", "version", "ownerUid", "state",
  "createdAt", "expiresAt", "consentRevision", "accessVersion"];

function localAiDraftCleanup28Enabled(env = process.env) {
  return env.ENABLE_AI_DRAFT_CLEANUP_28_QA === "true" &&
    localAiDraft28Enabled(env);
}

function validDraft(row) {
  return row?.state === "active" && typeof row.id === "string" &&
    /^[a-f0-9-]{36}$/.test(row.id) &&
    typeof row.ownerUid === "string" && Boolean(row.ownerUid) &&
    Number.isSafeInteger(row.generation) && row.generation > 0 &&
    Number.isSafeInteger(row.version) && row.version >= 0 &&
    Number.isSafeInteger(row.consentRevision) && row.consentRevision > 0 &&
    typeof row.accessVersion === "string" &&
    row.createdAt instanceof Timestamp && row.expiresAt instanceof Timestamp;
}

async function runAiDraftCleanup28QA(app,
    {nowMs = Date.now(), limit = 25, cursor} = {}) {
  if (!localAiDraftCleanup28Enabled() ||
      app.options.projectId !== process.env.GCLOUD_PROJECT) {
    throw new HttpsError("failed-precondition", "Limpieza solo en QA local.");
  }
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 ||
      !Number.isInteger(limit) || limit < 1 || limit > 25 ||
      (cursor !== undefined && (typeof cursor !== "string" || !cursor ||
        cursor.includes("/") || /^__.*__$/.test(cursor) ||
        Buffer.byteLength(cursor) > 1500))) {
    throw new TypeError("Página de limpieza inválida.");
  }
  const now = Timestamp.fromMillis(nowMs);
  const db = getFirestore(app);
  const query = db.collection(draftCollection).where("state", "==", "active")
      .orderBy(FieldPath.documentId()).select().limit(limit + 1);
  const page = await (cursor === undefined ? query : query.startAfter(cursor))
      .get();
  const candidates = page.docs.slice(0, limit);
  let archived = 0;
  for (const candidate of candidates) {
    archived += await db.runTransaction(async (tx) => {
      if (!localAiDraftCleanup28Enabled() ||
          !await manualDiaryEnabled(db, tx)) return 0;
      const [current] = await tx.getAll(candidate.ref, {fieldMask: metadata});
      // Leave any new generation, edit or confirmation to the next sweep.
      if (!current.updateTime?.isEqual(candidate.updateTime)) return 0;
      const row = current.data();
      if (!validDraft(row) || row.createdAt.toMillis() > nowMs) return 0;
      const expired = row.expiresAt.toMillis() <= nowMs;
      if (!expired && await currentDraftAuthority28QA(
          db, tx, candidate.id, row,
      )) return 0;
      const reason = expired ? "expired" : "authority_changed";
      archiveDraft(tx, current, reason, now);
      // The draft slot can be reused. Keep a separate content-free trace.
      tx.create(current.ref.collection("retention").doc(row.id), {
        generation: row.generation, version: row.version, reason,
        archivedAt: now,
      });
      return 1;
    });
  }
  return {scanned: candidates.length, archived,
    nextCursor: page.size > limit ? candidates.at(-1).id : null};
}

module.exports = {localAiDraftCleanup28Enabled, runAiDraftCleanup28QA};
