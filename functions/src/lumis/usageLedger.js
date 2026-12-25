const {FieldValue, getFirestore} = require("firebase-admin/firestore");
const {
  localLumisEnabled, SESSION_BUDGET_V1, validId,
} = require("./sessionBudget");
const {SYNTHETIC_TARIFF_V1, usageCost} = require("./usageCost");

function operationRefs(app, scope) {
  if (!localLumisEnabled() ||
      app?.options?.projectId !== process.env.GCLOUD_PROJECT) {
    throw new Error("Lumis requires the local demo emulators.");
  }
  const {uid, therapyId, sessionId, operationId} = scope;
  if (![uid, therapyId, sessionId, operationId].every(validId)) {
    throw new TypeError("Invalid Lumis operation scope.");
  }
  const db = getFirestore(app);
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
async function reserveLumisUsage(app, scope, estimate) {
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
        configuration?.version !== SESSION_BUDGET_V1.version ||
        configuration.currency !== SESSION_BUDGET_V1.currency ||
        configuration.budgetMicros !== SESSION_BUDGET_V1.budgetMicros ||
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
      heldMicros: cost.micros,
      chargedMicros: 0,
      reservedAt: FieldValue.serverTimestamp(),
    };
    tx.create(refs.operation, record);
    tx.update(refs.balance, {heldBudgetMicros: held + cost.micros});
    return {...operationResult(record), created: true};
  });
}

// A failure means the upstream source proved that nothing was billed.
async function settleLumisUsage(app, scope, {outcome, usage}) {
  const refs = operationRefs(app, scope);
  if (!["completed", "failed"].includes(outcome) ||
      (outcome === "failed" && usage !== undefined)) {
    throw new TypeError("Invalid Lumis settlement.");
  }

  return refs.db.runTransaction(async (tx) => {
    const [operationDoc, balanceDoc, therapy, profile, user, appointment] =
      await tx.getAll(refs.operation, refs.balance, refs.therapy,
          refs.profile, refs.user, refs.appointment);
    const operation = operationDoc.data();
    if (!operation) return {status: "not_reserved"};
    validateReplay(scope, operation);
    const actual = outcome === "failed" ? {usage: null, micros: 0} :
      usageCost(usage, operation.tariff);
    if (operation.status !== "reserved") {
      if (operation.outcome !== outcome ||
          (actual.usage && !sameUsage(operation.actualUsage, actual.usage))) {
        throw new Error("Conflicting Lumis settlement replay.");
      }
      return operationResult(operation);
    }

    const balance = balanceDoc.data();
    const sameGrant = balance?.status === "active" &&
      balance.sessionId === operation.sessionId &&
      balance.confirmationOrder === operation.confirmationOrder &&
      balance.configuration?.version === operation.budgetVersion;
    const allowed = sameGrant &&
      privacyRevision(profile) === operation.privacyRevision &&
      accessAllowed(
          scope, therapy.data(), profile.data(), user.data(),
          appointment.data(),
      );
    const chargedMicros = allowed ?
      Math.min(actual.micros, operation.heldMicros) : 0;
    const uncoveredMicros = actual.micros - chargedMicros;
    const record = {
      outcome,
      status: !allowed ? "closed" :
        outcome === "failed" ? "failed" : "settled",
      actualUsage: actual.usage,
      actualMicros: actual.micros,
      chargedMicros,
      uncoveredMicros,
      settledAt: FieldValue.serverTimestamp(),
    };
    if (sameGrant) {
      const held = balanceHold(balance);
      if (operation.heldMicros > held) {
        throw new Error("Missing Lumis hold.");
      }
      tx.update(refs.balance, {
        heldBudgetMicros: held - operation.heldMicros,
        remainingBudgetMicros: balance.remainingBudgetMicros - chargedMicros,
      });
    }
    tx.update(refs.operation, record);
    return operationResult({...operation, ...record});
  });
}

module.exports = {reserveLumisUsage, settleLumisUsage};
