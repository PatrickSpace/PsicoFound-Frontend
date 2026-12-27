const {stopDiaryReminder} = require("../notifications/diaryReminder28");
const {formalization37Enabled} = require("../onboarding/formalization37Qa");
const {FieldValue, getFirestore} = require("firebase-admin/firestore");
const {HttpsError} = require("firebase-functions/v2/https");
const {blockRef, privacyEnabled} = require("./privacy17Gate");
const {requirePatientRole} = require("./accessPolicy");
const {fingerprint} = require("../payments/commercialPolicy");
const {resolveSchedule} = require("../appointments/schedulePolicy.mjs");
const {replaceAppointmentSummary} =
  require("../appointments/appointmentDomain");
const {quotePrivacy17Cancellation} =
  require("../payments/privacy17CancellationQuote");

const isId = (value) => typeof value === "string" &&
  /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const isOpen = (status) => ["pendiente", "confirmada"].includes(status);
const isCurrent = (status) => ["activo", "pausa", "pausado"].includes(status);
const errors = {
  denied: () => new HttpsError("permission-denied", "Acción no autorizada."),
  stale: () => new HttpsError(
      "aborted", "El desglose cambió. Revísalo otra vez.",
  ),
};
const currentStatus = (snapshot) => snapshot.data()?.status || "active";

async function cancellationItems(db, tx, docs, now, cancelledBy = "patient") {
  const items = [];
  for (const doc of docs) {
    const appointment = {...doc.data(), id: doc.id};
    if (!isOpen(appointment.estado)) continue;
    const {start} = resolveSchedule(appointment);
    if (!start) {
      throw new HttpsError(
          "failed-precondition", "Revisa primero una cita sin horario válido.",
      );
    }
    if (start.getTime() <= now) continue;
    const slot = isId(appointment.availabilitySlotId) ?
      await tx.get(db.doc(
          `therapist_availability/${appointment.availabilitySlotId}`,
      )) : null;
    const payment = isId(appointment.paymentOperationId) ?
      await tx.get(db.collection("payment_operations")
          .doc(appointment.paymentOperationId)) :
      null;
    const origin = payment?.data();
    const quote = !appointment.paymentOperationId ? {status: "not_applicable"} :
      origin?.provider === "synthetic" &&
      origin.externalPaidMinor === origin.amountMinor ?
        quotePrivacy17Cancellation({
          appointment, originalPayment: {...origin, id: payment.id},
          originalFeeMinor: origin.reconciledFeeMinor, now, cancelledBy,
        }) : {status: "payment_unverifiable"};

    items.push({
      doc, slot, appointment, line: {
        appointmentId: doc.id, therapyId: appointment.terapiaId,
        version: appointment.version || 1, startsAt: start.toISOString(),
        ...quote,
      },
    });
  }
  return items.sort((a, b) => a.doc.id.localeCompare(b.doc.id));
}

function scheduleCancellation(
    db, tx, items, therapies, uid, action, at, cancelledBy = "patient",
) {
  const summaries = new Map();
  for (const {doc, slot, line, closeSlot} of items) {
    const therapy = therapies.find((entry) => entry.id === line.therapyId);
    if (!therapy) throw errors.stale();
    const update = {
      estado: "cancelada", cancelledAt: at, updatedAt: at,
      cancelledBy: uid, cancellationActorMode: cancelledBy,
      version: line.version + 1, cancellationReason: "Privacidad de la cuenta",
    };
    tx.update(doc.ref, update);
    if (slot?.data()?.appointmentId === doc.id) {
      tx.update(slot.ref, {
        status: closeSlot ? "closed" : "available",
        bookedBy: "", appointmentId: "", updatedAt: at,
      });
    }
    const current = summaries.get(therapy.id) || therapy.data().citas;
    summaries.set(therapy.id, replaceAppointmentSummary(current, doc.id, {
      estado: "cancelada",
    }));
    // Only QA-owned ledger records are written. No provider SDK is called.
    if (line.status === "review_required") {
      tx.create(db.doc(`privacy_17_demo_cases/qa-${doc.id}`), {
        synthetic: true,
        scope: cancelledBy === "psychologist" ? "professional" : "patient",
        patientUid: doc.data().pacienteUid, version: 0, createdAt: at,
        ...(cancelledBy === "psychologist" ? {paymentChoice: "pending"} : {}),
        reviewStatus: "pending_review",
        originalPaymentCode: `qa-${line.originalPaymentId}`,
        originalPaidMinor: line.originalPaidMinor,
        penaltyMinor: line.penaltyMinor,
        gatewayFeeOnPenaltyMinor: line.gatewayFeeOnPenaltyMinor,
        refundMinor: line.refundMinor,
      });
    }
    tx.create(db.doc(`privacy_17_cancellations/${doc.id}`), {
      ...line, uid, action, createdAt: at,
    });
  }
  return summaries;
}

async function managePrivacy17Profile(request) {
  const {auth, data = {}} = request;
  if (!auth) throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  const {action, intent, therapistId, requestId} = data;
  const uid = auth.uid;
  const db = getFirestore();
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    if (!await privacyEnabled(db, tx)) {
      throw new HttpsError("failed-precondition", "Privacidad QA desactivada.");
    }
    const profile = db.doc(`privacy_17_patients/${uid}`);
    const [user, state] = await tx.getAll(db.doc(`users/${uid}`), profile);
    requirePatientRole(user.data());
    const status = currentStatus(state);
    const receipt = state.data()?.receipt || null;
    if (action === "status") {
      const [blocked, refunds, affected, cases] = await Promise.all([
        tx.get(profile.collection("blocked")),
        tx.get(profile.collection("refunds")),
        tx.get(profile.collection("affected")),
        tx.get(db.collection("privacy_17_demo_cases")
            .where("patientUid", "==", uid)),
      ]);
      const identifiable = refunds.docs.filter((doc) =>
        /^QA-[A-F0-9]{12}$/.test(doc.data().caseCode || ""));
      const queue = identifiable.length ? await tx.getAll(
          ...identifiable.map((doc) => db.doc(
              `privacy_17_wallet_reviews/${doc.data().caseCode}`,
          )),
      ) : [];
      const reviewed = new Set(queue.filter((doc) => {
        const review = doc.data();
        return review?.synthetic === true && review.ownerUid === uid &&
          review.status === "reviewed_unverifiable";
      }).map((doc) => doc.id));
      return {
        status, receipt, recommendationAvailable: !affected.empty,
        eligibleCases: cases.docs.filter((doc) => {
          const {scope, paymentChoice} = doc.data();
          return scope === "professional" && paymentChoice === "pending";
        }).map((doc) => ({
          id: doc.id, amountMinor: doc.data().refundMinor,
        })),
        refunds: refunds.docs.map((doc) => {
          const {amountMinor, status, caseCode} = doc.data();
          return {
            amountMinor, caseCode,
            status: reviewed.has(caseCode) ? "reviewed_unverifiable" : status,
          };
        }),
        blocked: blocked.docs.filter((doc) => doc.data().blocked === true)
            .map((doc) => ({id: doc.id, name: doc.data().name})),
      };
    }

    if (action === "choose_compensation") {
      return chooseProfessionalCompensation(db, tx, uid, status, data);
    }

    const blockAction = intent === "block" || action === "unblock";
    if (blockAction && !isId(therapistId)) {
      throw new HttpsError("invalid-argument", "Selecciona un profesional.");
    }
    const block = blockAction ?
      await tx.get(blockRef(db, uid, therapistId)) : null;
    const at = FieldValue.serverTimestamp();
    if (action === "unblock" && status === "active") {
      if (block.data()?.blocked === true) {
        tx.update(block.ref, {blocked: false, updatedAt: at});
      }
      return {status};
    }
    if (action === "reactivate" && status === "suspended") {
      tx.update(profile, {status: "active", updatedAt: at});
      return {status: "active"};
    }
    if (action === "withdraw" && status === "deletion_requested") {
      tx.update(profile, {
        "status": state.data().previousStatus,
        "receipt.status": "withdrawn", "updatedAt": at,
      });
      return {status: state.data().previousStatus};
    }
    if (!["preview", "confirm"].includes(action) ||
        !["block", "suspend", "request_deletion"].includes(intent)) {
      throw new HttpsError("invalid-argument", "Acción no disponible.");
    }
    if (action === "confirm" && !isId(requestId)) {
      throw new HttpsError("invalid-argument", "Identifica la operación.");
    }
    const op = action === "confirm" ? await tx.get(
        profile.collection("operations").doc(requestId),
    ) : null;
    const signature = fingerprint({
      intent, therapistId: therapistId || null, quoteId: data.quoteId || null,
      walletChoice: data.walletChoice || null, scope: data.scope || null,
    });
    if (op?.exists) {
      if (op.data().signature !== signature) throw errors.stale();
      return op.data().result;
    }
    if (status !== "active" && !(status === "suspended" &&
        intent === "request_deletion")) throw errors.denied();
    if (intent === "block" && block.data()?.blocked === true) {
      throw errors.denied();
    }

    const linkedTherapies = await tx.get(db.collection("terapias")
        .where("pacienteUid", "==", uid));
    const therapies = linkedTherapies.docs.filter((doc) =>
      !blockAction || doc.data().terapeutaId === therapistId);
    if (blockAction && !therapies.length) throw errors.denied();
    const closing = blockAction ? therapies.filter(
        (doc) => isCurrent(doc.data().estado),
    ) : [];
    const visits = await tx.get(db.collection("citas")
        .where("pacienteUid", "==", uid));
    const ids = new Set(therapies.map((doc) => doc.id));
    const scopedVisits = visits.docs.filter((doc) =>
      !blockAction || ids.has(doc.data().terapiaId));
    if (therapies.length + scopedVisits.length > 180) {
      throw new HttpsError(
          "resource-exhausted", "Este caso necesita revisión de soporte.",
      );
    }
    const items = await cancellationItems(db, tx, scopedVisits, now);
    const walletRef = db.doc(`reschedule_credit_demo_wallets/${uid}`);
    const wallet = blockAction ? null : await tx.get(walletRef);
    const available = wallet?.data()?.availableMinor ?? 0;
    const balanceVerified = Number.isSafeInteger(available) && available >= 0;
    const balance = balanceVerified ? available : null;
    const lines = items.map(({line}) => line);
    const quoteId = fingerprint({
      intent, status, therapistId: therapistId || null,
      closing: closing.map((doc) => doc.id), lines, balance,
      walletVersion: wallet?.data()?.version || 0,
    });
    if (action === "preview") {
      return {quoteId, lines, closing: closing.length, balance};
    }
    if (data.confirm !== true || data.quoteId !== quoteId) throw errors.stale();
    const deletion = intent === "request_deletion";
    if (deletion) {
      const age = now / 1000 - Number(auth.token?.auth_time);
      if (!Number.isFinite(age) || age < 0 || age > 300 ||
          auth.token?.email_verified !== true) {
        throw new HttpsError("failed-precondition", "Vuelve a autenticarte.");
      }
      if (!["patient", "whole_account"].includes(data.scope)) {
        throw new HttpsError("invalid-argument", "Selecciona el perfil.");
      }
    }
    const validWalletChoice = ["retain", "refund"].includes(data.walletChoice);
    if (intent === "suspend" && !validWalletChoice) {
      throw new HttpsError("invalid-argument", "Indica el destino del saldo.");
    }
    const nextStatus = deletion ? "deletion_requested" :
      intent === "suspend" ? "suspended" : status;
    const result = {status: nextStatus};
    const summaries = scheduleCancellation(
        db, tx, items, therapies, uid, intent, at,
    );
    const closeIds = new Set(closing.map((doc) => doc.id));
    for (const therapy of therapies) {
      if (therapy.get("estado") === "activo" &&
          (nextStatus !== "active" || closeIds.has(therapy.id))) {
        stopDiaryReminder(tx, db, uid, therapy.id);
      }
      if (summaries.has(therapy.id) || closeIds.has(therapy.id)) {
        tx.update(therapy.ref, {
          ...(summaries.has(therapy.id) ?
            {citas: summaries.get(therapy.id)} : {}),
          ...(closeIds.has(therapy.id) ? {estado: "cancelado"} : {}),
          updatedAt: at,
        });
      }
    }
    if (block) {
      const name = therapies[0].data().terapeutaNombre || "Profesional";
      tx.set(block.ref, {blocked: true, name, updatedAt: at});
    } else {
      const shortCode = fingerprint({uid, requestId}).slice(0, 12);
      const code = `QA-${shortCode.toUpperCase()}`;
      result.receipt = deletion ? {
        code, status: "pending_review", scope: data.scope,
        submittedAt: new Date(now).toISOString(),
      } : null;
      tx.set(profile, {
        status: nextStatus, previousStatus: status, updatedAt: at,
        receipt: result.receipt,
      }, {merge: true});
      if ((deletion || data.walletChoice === "refund") &&
          (balance > 0 || !balanceVerified)) {
        if (balanceVerified) {
          tx.update(walletRef, {
            availableMinor: 0, version: (wallet.data().version || 0) + 1,
            updatedAt: at,
          });
        }
        const review = {
          amountMinor: balance, status: "payment_unverifiable",
          createdAt: at, caseCode: code,
        };
        tx.create(profile.collection("refunds").doc(requestId), review);
        tx.create(db.doc(`privacy_17_wallet_reviews/${code}`), {
          ...review, synthetic: true, currency: "PEN", version: 0,
          ownerUid: uid,
        });
      }
    }
    tx.create(op.ref, {signature, result, createdAt: at});
    return result;
  });
}

async function chooseProfessionalCompensation(db, tx, uid, status, data) {
  if (!isId(data.caseId) || !["credit", "original"].includes(data.choice) ||
      status !== "active" || data.confirm !== true) throw errors.denied();
  const ref = db.doc(`privacy_17_demo_cases/${data.caseId}`);
  const walletRef = db.doc(`reschedule_credit_demo_wallets/${uid}`);
  const [record, wallet] = await tx.getAll(ref, walletRef);
  const entry = record.data();
  if (entry?.synthetic !== true || entry.scope !== "professional" ||
      entry.patientUid !== uid) throw errors.denied();
  if (entry.paymentChoice === data.choice) return {choice: data.choice};
  if (entry.paymentChoice !== "pending" ||
      entry.reviewStatus !== "pending_review") {
    throw errors.stale();
  }
  const now = FieldValue.serverTimestamp();
  if (data.choice === "credit") {
    const amount = entry.refundMinor;
    const available = wallet.data()?.availableMinor ?? 0;
    if (![available, amount, available + amount].every(
        (value) => Number.isSafeInteger(value) && value >= 0,
    )) throw errors.stale();
    tx.set(walletRef, {
      availableMinor: available + amount,
      version: (wallet.data()?.version || 0) + 1,
      updatedAt: now,
    }, {merge: true});
  }
  tx.update(ref, {
    paymentChoice: data.choice, updatedAt: now,
    ...(data.choice === "credit" ? {reviewStatus: "credited_demo"} : {}),
  });
  tx.create(ref.collection("audit").doc("patient_choice"), {
    action: "choose_compensation", actorUid: uid, choice: data.choice,
    updatedAt: now,
  });
  return {choice: data.choice};
}

module.exports = {managePrivacy17Profile};

async function managePrivacy17Professional(request) {
  const {auth, data = {}} = request;
  if (!auth) throw new HttpsError("unauthenticated", "Debes iniciar sesión.");
  const db = getFirestore();
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    if (!await privacyEnabled(db, tx)) {
      throw new HttpsError("failed-precondition", "Privacidad QA desactivada.");
    }
    const uid = auth.uid;
    const user = (await tx.get(db.doc(`users/${uid}`))).data() || {};
    if (!user.roles?.includes("psychologist") && user.rol !== "psicologo") {
      throw errors.denied();
    }
    const professionals = await tx.get(db.collection("therapists")
        .where("uid", "==", uid).limit(2));
    if (professionals.size !== 1) throw errors.denied();
    const professional = professionals.docs[0];
    const stateRef = db.doc(`privacy_17_professionals/${professional.id}`);
    const state = await tx.get(stateRef);
    const status = currentStatus(state);
    const at = FieldValue.serverTimestamp();
    const {action} = data;
    const appointments = db.collection("citas")
        .where("terapeutaId", "==", professional.id);
    if (action === "status") {
      const docs = await tx.get(appointments
          .where("estado", "in", ["pendiente", "confirmada"]));
      return {status, formalization37: formalization37Enabled(db) &&
        Boolean(professional.get("formalization37Reference")),
      notice: state.get("formalization37Notice") ?? null,
      appointments: docs.docs.map((doc) => ({
        id: doc.id,
        startsAt: resolveSchedule(doc.data()).start?.toISOString() || null,
      }))};
    }
    if (action === "start" && data.confirm === true) {
      if (status === "active") {
        const formalization37 = formalization37Enabled(db) &&
          Boolean(professional.get("formalization37Reference"));
        if (formalization37 && auth.token?.email_verified !== true) {
          throw errors.denied();
        }
        const exception = data.noticeException ?? null;
        const validException = ["force_majeure", "professional_impediment"]
            .includes(exception);
        if ((exception !== null && (!formalization37 || !validException)) ||
            Object.keys(data).some((key) =>
              !["action", "confirm", "noticeException"].includes(key))) {
          throw new HttpsError("invalid-argument", "Revisa el preaviso.");
        }
        const notice = {requestedAtMs: now, earliestCloseAtMs: now +
          15 * 86_400_000, exception};
        tx.set(stateRef, {
          ...(formalization37 ? {formalization37Notice: notice} : {}),
          status: "closing", uid, version: (state.data()?.version || 0) + 1,
          updatedAt: at,
        }, {merge: true});
        return {status: "closing"};
      }
      if (status === "closing") return {status};
    }
    if (action === "request_reactivation" && status === "closed") {
      tx.update(stateRef, {
        status: "reactivation_review", version: state.data().version + 1,
        updatedAt: at,
      });
      return {status: "reactivation_review"};
    }
    if (!["preview_cancel", "cancel"].includes(action) ||
        status !== "closing" || !isId(data.appointmentId)) {
      throw errors.denied();
    }
    const appointment = await tx.get(db.doc(`citas/${data.appointmentId}`));
    const visit = appointment.data();
    if (visit?.terapeutaId !== professional.id || !isId(visit.terapiaId)) {
      throw errors.denied();
    }
    const ref = db.doc(`privacy_17_cancellations/${appointment.id}`);
    const replay = await tx.get(ref);
    if (action === "cancel" && replay.data()?.uid === uid &&
        replay.data()?.action === "professional_exit") {
      return {status: "cancelled"};
    }
    const therapy = await tx.get(db.doc(`terapias/${visit.terapiaId}`));
    if (therapy.data()?.terapeutaId !== professional.id ||
        therapy.data().pacienteUid !== visit.pacienteUid) throw errors.denied();
    const items = await cancellationItems(
        db, tx, [appointment], now, "psychologist",
    );
    if (!items.length) throw errors.stale();
    const [item] = items;
    const quoteId = fingerprint(item.line);
    if (action === "preview_cancel") return {quoteId, line: item.line};
    if (data.confirm !== true || data.quoteId !== quoteId) throw errors.stale();
    item.closeSlot = true;
    const summaries = scheduleCancellation(
        db, tx, items, [therapy], uid, "professional_exit", at, "psychologist",
    );
    tx.update(therapy.ref, {citas: summaries.get(therapy.id), updatedAt: at});
    // The affected patient can opt into the existing recommendation route.
    const affected = db.doc(
        `privacy_17_patients/${visit.pacienteUid}/affected/${therapy.id}`,
    );
    tx.set(affected, {
      previousTherapyId: therapy.id, status: "eligible_for_matching",
      updatedAt: at,
    }, {merge: true});
    return {status: "cancelled"};
  });
}

module.exports.managePrivacy17Professional = managePrivacy17Professional;
