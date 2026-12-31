const {createHash, createHmac} = require("node:crypto");
const {getAuth} = require("firebase-admin/auth");
const {FieldValue, Timestamp, getFirestore} =
    require("firebase-admin/firestore");

const queue = "affiliateRegistrationQueue";
const pattern = /^[A-Za-z0-9_-]{43}$/;
const minute = 60 * 1000;
const day = 24 * 60 * minute;
const eligibilityWindow = 15 * minute;
const iso = (ms = Date.now()) => new Date(ms).toISOString();

function registrationRef(db, uid) {
  const key = createHash("sha256")
      .update("lurems-app-patient-v1:" + uid).digest("hex");
  return db.collection(queue).doc(key);
}

async function enrollPatient(tx, db, uid, email, referral, startedAt) {
  if (typeof referral !== "string" || !pattern.test(referral)) return;
  const ref = registrationRef(db, uid);
  const funnelRef = db.collection("referralFunnelAccountQueue").doc(ref.id);
  const [previous, funnel] = await Promise.all([tx.get(ref),
    process.env.ENABLE_REFERRAL_FUNNEL_P1 === "true" ?
        tx.get(funnelRef) : Promise.resolve(null)]);
  if (previous.exists) return;
  if (funnel && !funnel.exists) {
    tx.create(funnelRef, {uid, referral, startedAt:
        iso(startedAt), status: "pending",
    nextAttemptAt: iso(startedAt), attempts: 0});
  }
  tx.create(ref, {
    uid,
    email: email.toLowerCase(),
    referral,
    stage: "verification",
    startedAt: iso(startedAt),
    nextAttemptAt: iso(startedAt),
    attempts: 0,
  });
}

function excludedAccount(profile, auth) {
  const claims = auth.customClaims || {};
  const roles = [profile.rol, claims.role,
    ...(Array.isArray(profile.roles) ? profile.roles : []),
    ...(Array.isArray(claims.roles) ? claims.roles : [])];
  return profile.registrationIntent !== "patient" || profile.isTestAccount ||
    claims.isTestAccount || claims.admin ||
    roles.some((role) => ["admin", "psicofound-admin"].includes(role));
}

async function observeVerification(db, ref, auth, defer = false) {
  return db.runTransaction(async (tx) => {
    const job = await tx.get(ref);
    if (!job.exists) return "not_enrolled";
    if (job.get("stage") !== "verification") {
      return job.get("stage") === "excluded" ? "not_enrolled" : "verified";
    }
    const profile = (await tx.get(db.collection("users").doc(auth.uid))).data();
    const creation = Date.parse(auth.metadata.creationTime);
    const started = Date.parse(job.get("startedAt"));
    if (!profile || !pattern.test(job.get("referral") || "") ||
        auth.disabled || excludedAccount(profile, auth) ||
        !Number.isFinite(creation) || creation < started - eligibilityWindow ||
        creation > started || auth.email?.toLowerCase() !== job.get("email")) {
      tx.update(ref, {
        stage: "excluded", referral: FieldValue.delete(),
        email: FieldValue.delete(),
        nextAttemptAt: FieldValue.delete(),
      });
      return "not_enrolled";
    }
    if (!auth.emailVerified) {
      if (defer) {
        // Recent signups can verify from the email without an app session.
        const age = Date.now() - started;
        const wait = age > 2 * day ? 180 : 10;
        tx.update(ref, {
          nextAttemptAt: age > 30 * day ?
            FieldValue.delete() : iso(Date.now() + wait * minute),
          ...(age > 7 * day ? {referral: FieldValue.delete()} : {}),
        });
      }
      return "waiting";
    }
    const email = auth.email.trim().toLowerCase();
    const displayName = String(profile.nombre || "").trim() ||
      email.split("@")[0];
    const verifiedAt = iso();
    const referral = job.get("referral");
    tx.update(ref, {
      stage: "delivery", verifiedAt, nextAttemptAt: verifiedAt,
      referral: FieldValue.delete(), email: FieldValue.delete(),
      payload: {
        version: 1, type: "patient.verified", accountKey: ref.id,
        eventId: "patient-verified-v1-" + ref.id,
        registeredAt: iso(creation), verifiedAt,
        ...(referral ? {referral} : {}),
        contact: {name: displayName.slice(0, 120), email},
      },
    });
    return "verified";
  });
}

function validEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    if (url.username || url.password) return false;
    if (process.env.FUNCTIONS_EMULATOR === "true") {
      return url.protocol === "http:" && url.hostname === "127.0.0.1";
    }
    return url.protocol === "https:";
  } catch {
    return false;
  }
}

async function publish(endpoint, secret, payload) {
  if (!secret || !validEndpoint(endpoint)) return "not_configured";
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const signature = createHmac("sha256", secret)
      .update(timestamp + ".").update(body).digest("hex");
  try {
    const response = await fetch(endpoint, {
      method: "POST", body, signal: AbortSignal.timeout(8000),
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        "X-Lurems-Timestamp": timestamp,
        "X-Lurems-Signature": signature,
      },
    });
    if (response.status === 200) {
      const receipt = await response.json();
      if (["accepted", "duplicate"].includes(receipt.status)) return "";
      if (receipt.status === "rejected") return "rejected";
    }
    return "receiver_" + response.status;
  } catch {
    return "receiver_unavailable";
  }
}

async function deliver(db, job, endpoint, secret) {
  const payload = job.get("payload");
  let failure = "rejected";
  if (pattern.test(payload?.referral || "")) {
    // Validate and reserve the pass with no personal data in the request.
    const {accountKey, eventId, registeredAt, verifiedAt, referral} = payload;
    failure = await publish(endpoint, secret, {
      version: 1, type: "patient.referral.claim", accountKey, eventId,
      registeredAt, verifiedAt, referral,
    });
    if (!failure) failure = await publish(endpoint, secret, payload);
  }
  await db.runTransaction(async (tx) => {
    const latest = await tx.get(job.ref);
    if (latest.get("stage") !== "delivery") return;
    if (!failure || failure === "rejected") {
      tx.update(job.ref, {
        stage: failure ? "excluded" : "delivered",
        ...(failure ? {} : {deliveredAt: iso()}),
        nextAttemptAt: FieldValue.delete(),
        payload: FieldValue.delete(),
        failure: FieldValue.delete(),
      });
    } else {
      const attempts = latest.get("attempts") + 1;
      const delay = Math.min(2 ** attempts, 60);
      tx.update(job.ref, {attempts, failure,
        nextAttemptAt: iso(Date.now() + delay * minute)});
    }
  });
}

async function flushFunnelAccounts(db, endpoint, secret) {
  if (process.env.ENABLE_REFERRAL_FUNNEL_P1 !== "true") return;
  const jobs = await db.collection("referralFunnelAccountQueue")
      .where("nextAttemptAt", "<=", iso()).limit(40).get();
  for (const job of jobs.docs) {
    const purgeAt = Timestamp.fromMillis(Date.now() + 90 * day);
    const queuedAt = Date.parse(job.get("startedAt"));
    if (!Number.isFinite(queuedAt) || Date
        .now() - queuedAt > 48 * 60 * minute) {
      await job.ref.update({status: "excluded", uid: FieldValue
          .delete(), referral: FieldValue.delete(), purgeAt,
      nextAttemptAt: FieldValue.delete()});
      continue;
    }
    try {
      const [account, profile] = await Promise.all([
        getAuth().getUser(job.get("uid")), db.collection(
            "users").doc(job.get("uid")).get(),
      ]);
      const started = Date.parse(job.get("startedAt"));
      const created = Date.parse(account.metadata.creationTime);
      if (!profile.exists || account.disabled ||
          excludedAccount(profile.data(), account) ||
          Date.now() - created > 48 * 60 * minute ||
          !Number.isFinite(created) ||
              created < started - eligibilityWindow || created > started) {
        await job.ref.update({status: "excluded", uid: FieldValue
            .delete(), referral: FieldValue.delete(), purgeAt,
        nextAttemptAt: FieldValue.delete()});
        continue;
      }
      const failure = await publish(endpoint, secret,
          {version: 1, type: "funnel.account",
            occurredAt: iso(created), accountKey: job
                .id, referral: job.get("referral"),
            authCreatedAt: iso(created), newAccountVerified: true});
      if (!failure || failure === "rejected") {
        await job.ref.update({status: failure ? "excluded" :
            "delivered", purgeAt, uid: FieldValue.delete(),
        referral: FieldValue.delete(), nextAttemptAt: FieldValue.delete()});
      } else {
        const attempts = (job.get("attempts") || 0) + 1;
        await job.ref.update({attempts, nextAttemptAt: iso(Date
            .now() + Math.min(2 ** attempts, 60) * minute)});
      }
    } catch (error) {
      if (error.code === "auth/user-not-found") {
        await job.ref.update({status: "excluded", uid: FieldValue
            .delete(), referral: FieldValue.delete(), purgeAt,
        nextAttemptAt: FieldValue.delete()});
      } else {
        const attempts = (job.get("attempts") || 0) + 1;
        await job.ref.update({attempts, nextAttemptAt: iso(Date
            .now() + Math.min(2 ** attempts, 60) * minute)});
      }
    }
  }
}

async function flushAffiliateRegistrations({endpoint, secret}) {
  if (!secret || !validEndpoint(endpoint)) return;
  const db = getFirestore();
  await flushFunnelAccounts(db, endpoint, secret);
  const jobs = db.collection(queue);
  const ready = await jobs.where("nextAttemptAt", "<=", iso())
      .orderBy("nextAttemptAt").limit(40).get();
  // Limit parallel outbound calls and avoid a single job delaying the batch.
  for (let index = 0; index < ready.docs.length; index += 5) {
    await Promise.all(ready.docs.slice(index, index + 5).map(async (job) => {
      if (job.get("stage") === "verification") {
        try {
          const account = await getAuth().getUser(job.get("uid"));
          if (await observeVerification(db, job.ref, account, true) ===
              "verified") {
            const verified = await job.ref.get();
            if (verified.get("stage") === "delivery") {
              await deliver(db, verified, endpoint, secret);
            }
          }
        } catch (error) {
          if (error.code === "auth/user-not-found") {
            await db.runTransaction(async (tx) => {
              const current = await tx.get(job.ref);
              if (current.get("stage") !== "verification") return;
              tx.update(job.ref, {stage: "excluded",
                referral: FieldValue.delete(), email: FieldValue.delete(),
                nextAttemptAt: FieldValue.delete()});
            });
          } else {
            await db.runTransaction(async (tx) => {
              const current = await tx.get(job.ref);
              if (current.get("stage") === "verification") {
                tx.update(job.ref, {
                  nextAttemptAt: iso(Date.now() + 5 * minute),
                });
              }
            });
          }
        }
      } else if (job.get("stage") === "delivery") {
        await deliver(db, job, endpoint, secret);
      }
    }));
  }
  const pending = jobs.where("stage", "==", "delivery");
  const [count, oldest] = await Promise.all([
    pending.count().get(),
    pending.orderBy("verifiedAt").limit(1).get(),
  ]);
  await publish(endpoint, secret, {
    version: 1, type: "sync.status", pending: count.data().count,
    oldest: oldest.docs[0]?.get("verifiedAt") || null, sentAt: iso(),
  });
}

module.exports = {
  enrollPatient, flushAffiliateRegistrations,
};
