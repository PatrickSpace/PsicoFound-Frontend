/* eslint-disable max-len */
const {createHash, randomUUID} = require("node:crypto");
const {FieldValue, Timestamp} = require("firebase-admin/firestore");
const {templateVersion, renderReviewEmail} = require("./templates");
const {requestTimeoutMs} = require("./transport");

const collectionName = "professional_review_emails";
const leaseMs = 2 * 60_000;
const idempotencyWindowMs = 24 * 60 * 60_000;
const maxAttempts = 6;
const retryDelaysMs = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 4 * 60 * 60_000];
const at = Timestamp.fromMillis;
const remove = FieldValue.delete;
const digest = (value) => createHash("sha256").update(value).digest("hex");

function enqueueReviewEmail(transaction, db, {requestId, userUid, decision, reviewedAt}) {
  const key = digest(JSON.stringify([requestId, decision]));
  transaction.create(db.collection(collectionName).doc(key), {
    requestId, userUid, decision, reviewedAt, templateVersion,
    status: "pending", attempts: 0, nextAttemptAt: reviewedAt,
    idempotencyKey: `professional-review/${key}`,
  });
}

function createReviewEmailWorker({db, getUser, from, origin, send, now = Date.now, logger}) {
  async function processEvent(ref) {
    const owner = randomUUID();
    const event = await db.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      const data = snapshot.data();
      const time = now();
      if (!data?.nextAttemptAt || data.nextAttemptAt.toMillis() > time) return null;
      const expires = at(time + leaseMs);
      tx.update(ref, {status: "processing", leaseOwner: owner, leaseExpiresAt: expires,
        nextAttemptAt: expires});
      return data;
    });
    if (!event) return;

    const update = (makePatch, requireLiveLease = false) => db.runTransaction(async (tx) => {
      const data = (await tx.get(ref)).data();
      if (data?.leaseOwner !== owner ||
          requireLiveLease && data.leaseExpiresAt.toMillis() < now() + requestTimeoutMs) {
        return false;
      }
      const patch = makePatch(data);
      if (!patch) return false;
      tx.update(ref, patch);
      return true;
    });
    const finish = async (status, code = null, fields = {}) => {
      const saved = await update(() => ({
        status, lastError: code, leaseOwner: remove(), leaseExpiresAt: remove(),
        nextAttemptAt: remove(), updatedAt: at(now()), ...fields,
      }));
      if (saved) {
        logger?.[code ? "warn" : "info"]("Professional review email", {
          eventId: ref.id, attempt: fields.attempts ?? event.attempts, status, code,
        });
      }
    };

    const deadline = event.firstAttemptAt ?
      event.firstAttemptAt.toMillis() + idempotencyWindowMs - leaseMs : Infinity;
    if (now() >= deadline) return finish("needs_review", "idempotency_window_expired");
    if (event.attempts >= maxAttempts) return finish("needs_review", "attempt_limit");

    let payload = event.payload;
    if (!payload) {
      let user;
      try {
        user = await getUser(event.userUid);
      } catch (error) {
        if (error.code === "auth/user-not-found") return finish("needs_review", "missing_auth_user");
        // A failure before sending is safe to retry; the lease makes the record due again.
        logger?.warn("Professional review email", {
          eventId: ref.id, attempt: event.attempts, status: "processing", code: "auth_lookup_failed",
        });
        throw error;
      }
      if (!user.email || !user.emailVerified || user.disabled) {
        return finish("needs_review", "recipient_unavailable");
      }
      try {
        payload = {from, to: [user.email], ...renderReviewEmail(event, origin)};
      } catch {
        return finish("needs_review", "template_configuration");
      }
    }

    const attempt = event.attempts + 1;
    const recorded = await update(() => now() < deadline ? {
      ...(event.payload ? {} : {
        payload, recipient: payload.to[0],
        contentHash: digest(JSON.stringify(payload)), firstAttemptAt: at(now()),
      }),
      attempts: attempt, lastAttemptAt: at(now()),
    } : null, true);
    if (!recorded) return;

    // The provider request is outside Firestore's retryable transaction.
    if (now() >= deadline) return finish("needs_review", "idempotency_window_expired", {attempts: attempt});
    const result = await send(event.idempotencyKey, payload);
    if (result.status === "accepted") {
      return finish("accepted", null, {
        attempts: attempt, provider: "resend", providerId: result.providerId, acceptedAt: at(now()),
      });
    }

    const fields = {attempts: attempt, lastDeliveryError: result.code, lastDeliveryStatus: result.status};
    const next = now() + Math.max(retryDelaysMs[attempt - 1] || 0, result.retryAfterMs || 0);
    if (result.status === "permanent") {
      await finish("needs_review", result.code, fields);
    } else if (attempt >= maxAttempts) {
      await finish("needs_review", "attempt_limit", fields);
    } else if (next >= deadline) {
      await finish("needs_review", "idempotency_window_expired", fields);
    } else {
      await finish("retry", result.code, {...fields, nextAttemptAt: at(next)});
    }
    return result.code;
  }

  async function drain({limit = 20, intervalMs = 550} = {}) {
    const due = await db.collection(collectionName)
        .where("nextAttemptAt", "<=", at(now())).orderBy("nextAttemptAt").limit(limit).get();
    for (const [index, snapshot] of due.docs.entries()) {
      if (index && intervalMs) await new Promise((resolve) => setTimeout(resolve, intervalMs));
      try {
        if (await processEvent(snapshot.ref) === "http_429") break;
      } catch {
        logger?.warn("Professional review email", {eventId: snapshot.id,
          status: "processing", code: "worker_interrupted"});
      }
    }
  }

  return {processEvent, drain};
}

module.exports = {collectionName, enqueueReviewEmail, createReviewEmailWorker,
  leaseMs, idempotencyWindowMs, maxAttempts, retryDelaysMs};
