const {FieldPath, getFirestore} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {performance} = require("node:perf_hooks");
const {expireAppointmentClosure23} = require("./closure23");
const {project, closureCollection, localClosureExpiry23Enabled} =
  require("./closure23Gate");

async function runClosureExpiry23QA(app, {
  clock = Date.now, limit = 10, budgetMs = 10_000, cursor,
} = {}) {
  if (!localClosureExpiry23Enabled() || app.options.projectId !== project) {
    throw new HttpsError("failed-precondition",
        "Vencimiento solo en QA local.");
  }
  const now = clock();
  if (!Number.isSafeInteger(now) || now < 0 ||
      !Number.isInteger(limit) || limit < 1 || limit > 25 ||
      !Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > 10_000) {
    throw new TypeError("Invalid QA expiry batch.");
  }
  if (cursor && (!Number.isSafeInteger(cursor.deadlineAtMs) ||
      cursor.deadlineAtMs < 0 || typeof cursor.id !== "string" ||
      !cursor.id || cursor.id.includes("/"))) {
    throw new TypeError("Invalid QA expiry cursor.");
  }
  const end = performance.now() + budgetMs;
  const db = getFirestore(app);
  let due = db.collection(closureCollection)
      .where("state", "==", "pending_confirmation")
      .where("deadlineAtMs", ">=", 0).where("deadlineAtMs", "<=", now)
      .orderBy("deadlineAtMs").orderBy(FieldPath.documentId()).limit(limit + 1);
  if (cursor) due = due.startAfter(cursor.deadlineAtMs, cursor.id);
  const page = await due.get();
  const outcomes = {eligible: 0, review_required: 0, skipped: 0, failed: 0};
  let attempted = 0;
  let last = cursor;
  for (const row of page.docs.slice(0, limit)) {
    if (performance.now() >= end) break;
    try {
      const result = await expireAppointmentClosure23(db, row.id, now);
      outcomes[result]++;
    } catch {
      // Keep it pending for the next sweep. Other rows can still progress.
      outcomes.failed++;
    }
    attempted++;
    last = {deadlineAtMs: row.get("deadlineAtMs"), id: row.id};
  }
  if (page.size > 0 && attempted === 0) {
    throw new Error("QA expiry budget exhausted before advancing.");
  }
  const hasMore = page.size > attempted;
  return {attempted, outcomes, hasMore,
    nextCursor: hasMore ? last : undefined};
}

module.exports = {runClosureExpiry23QA};
