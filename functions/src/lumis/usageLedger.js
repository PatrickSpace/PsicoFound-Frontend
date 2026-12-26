const {FieldValue, getFirestore} = require("firebase-admin/firestore");
const {
  localLumisEnabled, validId,
} = require("./sessionBudget");
const {validBudgetSnapshot} = require("./budgetPolicy");
const {SYNTHETIC_TARIFF_V1, usageCost} = require("./usageCost");
const {reportReservation, reportTransition} = require("./reportProjection");

const FIXTURE = "fixture-v1";
const CLAIM_WINDOW_MS = 120_000;
const EVIDENCE_WINDOW_MS = 300_000;
const PENDING = ["reserved", "in_flight", "billing_unknown"];

function demoFirestore(app) {
  if (!localLumisEnabled() ||
      app?.options?.projectId !== process.env.GCLOUD_PROJECT) {
    throw new Error("Lumis requires the local demo emulators.");
  }
  return getFirestore(app);
}

function clockValue(nowMs) {
  if (!Number.isSafeInteger(nowMs) || nowMs < 1 ||
      nowMs > Number.MAX_SAFE_INTEGER - EVIDENCE_WINDOW_MS) {
    throw new TypeError("Invalid Lumis clock.");
  }
  return nowMs;
}

function operationRefs(app, scope) {
  const db = demoFirestore(app);
  const {uid, therapyId, sessionId, operationId} = scope;
  if (![uid, therapyId, sessionId, operationId].every(validId)) {
    throw new TypeError("Invalid Lumis operation scope.");
  }
  return {
    db,
    balance: db.doc(`therapy_lumis_qa/${therapyId}`),
    operation: db.doc(`lumis_usage_qa/${operationId}`),
    therapy: db.doc(`terapias/${therapyId}`),
    profile: db.doc(`privacy_17_patients/${uid}`),
    user: db.doc(`users/${uid}`),
    appointment: db.doc(`citas/${sessionId}`),
  };
}

function accessAllowed(scope, therapy, profile, user, appointment) {
  return therapy?.pacienteUid === scope.uid && therapy.estado === "activo" &&
    (!profile || profile.status === "active") &&
    Boolean(user) && (!user.accountStatus || user.accountStatus === "active") &&
    appointment?.pacienteUid === scope.uid &&
    appointment.terapiaId === scope.therapyId &&
    appointment.paymentStatus === "confirmed" &&
    ["pendiente", "confirmada", "realizada"].includes(appointment.estado);
}

function privacyRevision(snapshot) {
  const value = snapshot.updateTime;
  return value ? `${value.seconds}:${value.nanoseconds}` : null;
}

function validateReplay(scope, operation) {
  if (operation.uid !== scope.uid || operation.therapyId !== scope.therapyId ||
      operation.sessionId !== scope.sessionId) {
    throw new Error("Conflicting Lumis operation scope.");
  }
}

function sameUsage(left, right) {
  return Object.keys(right).every((key) => left[key] === right[key]);
}

function balanceHold(balance) {
  const held = balance.heldBudgetMicros ?? 0;
  const remaining = balance.remainingBudgetMicros;
  if (!Number.isSafeInteger(held) || held < 0 ||
      !Number.isSafeInteger(remaining) || remaining < held ||
      remaining > balance.configuration?.budgetMicros) {
    throw new Error("Inconsistent Lumis balance.");
  }
  return held;
}

function operationResult(operation) {
  const {status, heldMicros, chargedMicros} = operation;
  return {status, heldMicros, chargedMicros};
}

// Internal only. The trusted caller binds an operation to the grant it saw.
async function reserveLumisUsage(app, scope, estimate, nowMs = Date.now()) {
  const recoveryAtMs = clockValue(nowMs) + CLAIM_WINDOW_MS;
  const refs = operationRefs(app, scope);
  const tariff = SYNTHETIC_TARIFF_V1;
  const cost = usageCost(estimate, tariff);
  if (cost.micros === 0) throw new TypeError("Lumis reserve must be positive.");

  return refs.db.runTransaction(async (tx) => {
    const [operationDoc, balanceDoc, therapy, profile, user, appointment] =
      await tx.getAll(refs.operation, refs.balance, refs.therapy,
          refs.profile, refs.user, refs.appointment);
    if (!accessAllowed(
        scope, therapy.data(), profile.data(), user.data(), appointment.data(),
    )) {
      return {status: "unavailable"};
    }
    const operation = operationDoc.data();
    const balance = balanceDoc.data();
    if (operation) {
      validateReplay(scope, operation);
      if (!sameUsage(operation.estimate, cost.usage)) {
        throw new Error("Conflicting Lumis reservation estimate.");
      }
      if (operation.status === "reserved" &&
          (balance?.status !== "active" ||
           balance.sessionId !== operation.sessionId ||
           balance.confirmationOrder !== operation.confirmationOrder ||
           privacyRevision(profile) !== operation.privacyRevision)) {
        return {status: "unavailable"};
      }
      return {...operationResult(operation), created: false};
    }

    const configuration = balance?.configuration;
    if (balance?.status !== "active" || balance.sessionId !== scope.sessionId ||
        !validBudgetSnapshot(configuration) ||
        !Number.isSafeInteger(balance.confirmationOrder)) {
      return {status: "unavailable"};
    }
    const held = balanceHold(balance);
    if (cost.micros > balance.remainingBudgetMicros - held) {
      return {status: "insufficient"};
    }

    const {uid, therapyId, sessionId} = scope;
    const record = {
      uid, therapyId, sessionId,
      confirmationOrder: balance.confirmationOrder,
      budgetVersion: configuration.version,
      privacyRevision: privacyRevision(profile),
      tariff,
      estimate: cost.usage,
      status: "reserved",
      recoveryAtMs,
      heldMicros: cost.micros,
      chargedMicros: 0,
      reservedAt: FieldValue.serverTimestamp(),
    };
    const update = {heldBudgetMicros: held + cost.micros};
    const reportId = reportReservation(tx, refs.db, balance, update,
        cost.micros, nowMs);
    if (reportId) record.reportId = reportId;
    tx.create(refs.operation, record);
    tx.update(refs.balance, update);
    return {...operationResult(record), created: true};
  });
}

function matchesGrant(balance, operation) {
  return balance?.status === "active" &&
    balance.sessionId === operation.sessionId &&
    balance.confirmationOrder === operation.confirmationOrder &&
    balance.configuration?.version === operation.budgetVersion;
}

function releaseHold(tx, ref, balance, operation, chargedMicros) {
  if (operation.heldMicros > balanceHold(balance)) {
    throw new Error("Missing Lumis hold.");
  }
  tx.update(ref, {
    heldBudgetMicros: (balance.heldBudgetMicros ?? 0) - operation.heldMicros,
    remainingBudgetMicros: balance.remainingBudgetMicros - chargedMicros,
  });
}

// The only supported adapter contract is the local, non-network fixture.
async function claimLumisUsage(app, scope, plan, nowMs = Date.now()) {
  const refs = operationRefs(app, scope);
  clockValue(nowMs);
  if (plan?.provider !== FIXTURE) {
    throw new Error("No enforceable Lumis limit for this adapter.");
  }
  const {inputTokens, maxOutputTokens} = plan;
  const ceiling = {
    input: inputTokens, cachedInput: 0, output: maxOutputTokens, reasoning: 0,
  };
  return refs.db.runTransaction(async (tx) => {
    const [doc, balance, therapy, profile, user, appointment] = await tx.getAll(
        refs.operation, refs.balance, refs.therapy,
        refs.profile, refs.user, refs.appointment,
    );
    const operation = doc.data();
    if (!operation) return {status: "not_reserved", claimed: false};
    validateReplay(scope, operation);
    if (operation.status !== "reserved") {
      return {status: operation.status, claimed: false};
    }
    if (!operation.recoveryAtMs || operation.recoveryAtMs <= nowMs ||
        !matchesGrant(balance.data(), operation) ||
        privacyRevision(profile) !== operation.privacyRevision ||
        !accessAllowed(
            scope, therapy.data(), profile.data(), user.data(),
            appointment.data(),
        )) {
      return {status: "unavailable", claimed: false};
    }
    const tariff = operation.tariff;
    const maximum = usageCost(ceiling, {
      ...tariff,
      input: Math.max(tariff.input, tariff.cachedInput),
      output: Math.max(tariff.output, tariff.reasoning),
    }).micros;
    if (maximum === 0 || maximum > operation.heldMicros ||
        operation.heldMicros > balanceHold(balance.data())) {
      throw new Error("Lumis limit exceeds the reserved budget.");
    }
    reportTransition(tx, refs, balance.data(), operation,
        {status: "in_flight"}, nowMs);
    tx.update(refs.operation, {
      status: "in_flight",
      limit: {provider: FIXTURE, inputTokens, maxOutputTokens, maximum},
      claimedAt: FieldValue.serverTimestamp(),
      recoveryAtMs: nowMs + EVIDENCE_WINDOW_MS,
    });
    return {status: "in_flight", claimed: true, inputTokens, maxOutputTokens};
  });
}

async function recoverLumisUsage(app, scope, nowMs = Date.now()) {
  const refs = operationRefs(app, scope);
  clockValue(nowMs);
  return refs.db.runTransaction(async (tx) => {
    const [doc, balance] = await tx.getAll(refs.operation, refs.balance);
    const operation = doc.data();
    if (!operation) return {status: "not_reserved"};
    validateReplay(scope, operation);
    const {status, recoveryAtMs} = operation;
    if (!["reserved", "in_flight"].includes(status) || recoveryAtMs > nowMs) {
      return {status};
    }
    // A legacy record with no explicit dispatch deadline is ambiguous.
    const next = status === "reserved" && recoveryAtMs ? "expired" :
      "billing_unknown";
    if (next === "expired" && matchesGrant(balance.data(), operation)) {
      releaseHold(tx, refs.balance, balance.data(), operation, 0);
    }
    reportTransition(tx, refs, balance.data(), operation,
        {status: next}, nowMs);
    tx.update(refs.operation, {
      status: next,
      recoveredAt: FieldValue.serverTimestamp(),
      recoveryAtMs: FieldValue.delete(),
    });
    return {status: next};
  });
}

async function recoverDueLumisUsage(app, nowMs = Date.now()) {
  const db = demoFirestore(app);
  const due = await db.collection("lumis_usage_qa")
      .where("recoveryAtMs", "<=", clockValue(nowMs))
      .orderBy("recoveryAtMs").limit(25).get();
  const results = [];
  for (const doc of due.docs) {
    const scope = {...doc.data(), operationId: doc.id};
    const result = await recoverLumisUsage(app, scope, nowMs);
    results.push({operationId: doc.id, ...result});
  }
  return results;
}

// Only trusted fixture evidence can close a dispatched or ambiguous attempt.
async function settleLumisUsage(app, scope, settlement) {
  const {db} = operationRefs(app, scope);
  return db.runTransaction((tx) =>
    settleLumisUsageInTransaction(app, tx, scope, settlement));
}

async function settleLumisUsageInTransaction(app, tx, scope,
    {outcome, usage, evidence}, {chargePatient = true} = {}) {
  const refs = operationRefs(app, scope);
  if (!["completed", "failed"].includes(outcome) ||
      (outcome === "failed" && usage !== undefined)) {
    throw new TypeError("Invalid Lumis settlement.");
  }

  const [operationDoc, balanceDoc, therapy, profile, user, appointment] =
    await tx.getAll(refs.operation, refs.balance, refs.therapy,
        refs.profile, refs.user, refs.appointment);
  const operation = operationDoc.data();
  if (!operation) return {status: "not_reserved"};
  validateReplay(scope, operation);
  const evidenceRequired = Boolean(operation.limit) ||
    operation.status === "billing_unknown" || !operation.recoveryAtMs &&
    operation.status === "reserved";
  const receipt = evidence && evidence.provider === FIXTURE &&
    evidence.operationId === scope.operationId &&
    validId(evidence.receiptId) ?
    evidence.receiptId : null;
  const requiresReceipt = evidenceRequired || evidence ||
    outcome === "completed" && PENDING.includes(operation.status);
  if (requiresReceipt && !receipt) {
    throw new Error("Verifiable Lumis evidence is required.");
  }
  if (operation.status === "reserved" && operation.recoveryAtMs &&
      outcome === "completed") {
    throw new Error("Lumis execution was not claimed.");
  }
  const actual = outcome === "failed" ? {usage: null, micros: 0} :
    usageCost(usage, operation.tariff);
  if (operation.status === "expired") return operationResult(operation);
  if (!PENDING.includes(operation.status)) {
    if (operation.outcome !== outcome ||
        (operation.receipt ?? null) !== receipt ||
        (actual.usage && !sameUsage(operation.actualUsage, actual.usage))) {
      throw new Error("Conflicting Lumis settlement replay.");
    }
    return operationResult(operation);
  }

  const balance = balanceDoc.data();
  const sameGrant = matchesGrant(balance, operation);
  const allowed = chargePatient && sameGrant &&
    privacyRevision(profile) === operation.privacyRevision &&
    accessAllowed(
        scope, therapy.data(), profile.data(), user.data(),
        appointment.data(),
    );
  const chargedMicros = allowed ?
    Math.min(actual.micros, operation.heldMicros) : 0;
  const uncoveredMicros = actual.micros - chargedMicros;
  const limit = operation.limit;
  const limitExceeded = Boolean(limit && actual.usage &&
    (actual.usage.input > limit.inputTokens ||
     actual.usage.output > limit.maxOutputTokens ||
     actual.micros > limit.maximum));
  const record = {
    outcome,
    receipt,
    recoveryAtMs: FieldValue.delete(),
    status: !allowed ? "closed" :
      outcome === "failed" ? "failed" : "settled",
    actualUsage: actual.usage,
    actualMicros: actual.micros,
    chargedMicros,
    uncoveredMicros,
    limitExceeded,
    settledAt: FieldValue.serverTimestamp(),
  };
  if (sameGrant) {
    releaseHold(tx, refs.balance, balance, operation, chargedMicros);
  }
  reportTransition(tx, refs, balance, operation, record, Date.now());
  tx.update(refs.operation, record);
  return operationResult({...operation, ...record});
}

module.exports = {
  reserveLumisUsage, claimLumisUsage, settleLumisUsage,
  settleLumisUsageInTransaction,
  recoverLumisUsage, recoverDueLumisUsage,
};
