/* eslint-disable max-len */
const {syncSessionBudgetQA} = require("../lumis/sessionBudget");
const {assertClosureBookingAllowed} = require("../appointments/closure23Gate");
const {FieldValue}=require("firebase-admin/firestore");
const {rescheduleCreditEnabled, settleNewBookingWallet, classifyCreditDifference}=require("./rescheduleCredit");
const {replaceAppointmentSummary, isOpenAppointment}=require("../appointments/appointmentDomain");
const {MAX_ACTIVE_THERAPIES, activeTherapiesQuery, readActiveTherapyGuard,
  markActiveTherapyAddition} = require("../therapy/activeTherapyLimit");
const {reschedulePreviewEnabled}=require("./reschedulePenalty");

const collection="reschedule_credit_demo_new_bookings";
function guard() {
  if (!rescheduleCreditEnabled() || !reschedulePreviewEnabled()) throw new Error("Reserva de saldo demo no habilitada.");
}
async function settleNewBookingCredit(db, {id, uid, action, payment, config, now=Date.now()}) {
  guard();
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Intento inválido.");
  return db.runTransaction(async (tx)=>{
    const ref=db.doc(`${collection}/${id}`);
    const attempt=(await tx.get(ref)).data();
    if (!attempt || attempt.uid!==uid) throw new Error("Intento no disponible.");
    const {quote, appointment, therapyBase, summary, operation}=attempt;
    const deadline=attempt.expiresAt.toMillis();
    let outcome; let receiptRef;
    if (action==="payment") {
      if (config?.mode!=="test" || !/^\d+$/.test(String(payment?.id))) throw new Error("Pago demo inválido.");
      receiptRef=db.doc(`reschedule_credit_demo_receipts/${payment.id}`);
      const previous=(await tx.get(receiptRef)).data();
      outcome=classifyCreditDifference({payment, config, now, receiptOwner: previous?.operationId, dueMinor: quote.creditDemo.dueMinor,
        operation: {id, status: attempt.status, paymentId: attempt.paymentId, expiresAtMs: deadline}});
      if (previous && outcome.action==="confirm") outcome={action: "review", reason: "receipt_already_registered"};
    } else if (action==="expire" && now>=deadline || action==="abandon") outcome={action: "release"};
    else return {status: attempt.status};
    if (outcome.action==="review") {
      tx.set(db.doc(`reschedule_credit_demo_review/${id}_${payment.id}`), {attemptId: id, paymentId: String(payment.id), reason: outcome.reason});
      return {status: "needs_review"};
    }
    if (attempt.status!=="awaiting_payment" || ["pending", "unchanged"].includes(outcome.action)) return {status: attempt.status};
    const walletRef=db.doc(`reschedule_credit_demo_wallets/${uid}`);
    const slotRef=db.doc(`therapist_availability/${appointment.availabilitySlotId}`);
    const therapyRef=db.doc(`terapias/${appointment.terapiaId}`);
    const appointmentRef=db.doc(`citas/${appointment.id}`);
    const paymentRef=db.doc(`payment_operations/${appointment.id}`);
    const wallet=(await tx.get(walletRef)).data();
    const slot=(await tx.get(slotRef)).data();
    const therapy=(await tx.get(therapyRef)).data();
    const therapist=(await tx.get(db.doc(`therapists/${appointment.terapeutaId}`))).data();
    const owner=therapist?.setupVersion===1 && therapist.uid ? (await tx.get(db.doc(`users/${therapist.uid}`))).data():null;
    const capacityGuard = !attempt.existingTherapy ? await readActiveTherapyGuard(tx, db, uid) : null;
    const competingTherapies = capacityGuard ? await tx.get(activeTherapiesQuery(db, uid)) : null;
    const wouldExceedTherapyCapacity = (competingTherapies?.docs.length || 0) >= MAX_ACTIVE_THERAPIES;
    const existingAppointment=(await tx.get(appointmentRef)).data();
    const existingPayment=(await tx.get(paymentRef)).data();
    const ownsHold=slot?.status==="reschedule_qa_hold" && slot.rescheduleQaAttemptId===id;
    const validTherapy=attempt.existingTherapy ? Boolean(therapy && therapy.pacienteUid===uid && therapy.terapeutaId===appointment.terapeutaId &&
      therapy.estado==="activo" && !(therapy.citas || []).some((cita)=>isOpenAppointment(cita.estado))) :
      !therapy && (attempt.startNewTherapy ? !wouldExceedTherapyCapacity : !competingTherapies.docs.length);
    const professionalReady=therapist && therapist.activo!==false &&
      (therapist.setupVersion!==1 || (owner && owner.accountStatus!=="suspended"));
    const stamp=FieldValue.serverTimestamp();
    const confirm=outcome.action==="confirm" && ownsHold && slot.therapistId===appointment.terapeutaId && validTherapy &&
      professionalReady && !existingAppointment && !existingPayment;
    if (confirm) {
      await assertClosureBookingAllowed(db, (ref) => tx.get(ref), therapyRef.id);
      await syncSessionBudgetQA(tx, db, therapyRef.id, appointmentRef.id, "confirmed");
    }
    const reviewed=outcome.action==="confirm" && !confirm;
    if (reviewed) {
      tx.set(db.doc(`reschedule_credit_demo_review/${id}_${payment.id}`),
          {attemptId: id, paymentId: String(payment.id), reason: wouldExceedTherapyCapacity ? "active-therapy-limit" : "reservation_inconsistent"});
    }
    tx.set(walletRef, settleNewBookingWallet(wallet, quote, confirm));
    if (ownsHold) {
      tx.update(slotRef, {status: confirm?"booked":"available", rescheduleQaAttemptId: "",
        bookedBy: confirm?uid:"", appointmentId: confirm?appointment.id:"", updatedAt: stamp});
    }
    const status=confirm?"confirmed":reviewed?"needs_review":action==="expire"?"expired":"released";
    tx.update(ref, {status, completedAt: stamp, ...(confirm?{paymentId: outcome.paymentId}:{})});
    if (confirm) {
      markActiveTherapyAddition(tx, capacityGuard);
      tx.create(receiptRef, {operationId: id, synthetic: true, appointmentId: appointment.id});
      tx.create(appointmentRef, {...appointment, paymentStatus: "confirmed", createdAt: stamp, updatedAt: stamp});
      tx.set(therapyRef, {...(therapy || {...therapyBase, createdAt: stamp}), initialAppointmentId: therapy?.initialAppointmentId || attempt.firstAppointmentId,
        citas: replaceAppointmentSummary(therapy?.citas, appointment.id, {...summary, paymentStatus: "confirmed"}), updatedAt: stamp}, {merge: true});
      tx.create(paymentRef, {...operation, status: "confirmed", externalPaidMinor: quote.creditDemo.dueMinor,
        paymentReference: `synthetic-${outcome.paymentId}`, createdAt: stamp, updatedAt: stamp});
      tx.create(db.doc(`reschedule_credit_demo_fundings/${appointment.id}`), {
        id: appointment.id, patientUid: uid, appointmentId: appointment.id, therapistId: appointment.terapeutaId, currency: "PEN", amountMinor: quote.amountMinor, status: "confirmed"});
      tx.create(db.doc(`reschedule_credit_demo_session_review/${appointment.id}`), {
        therapistId: appointment.terapeutaId, amountMinor: quote.amountMinor, psychologistPercent: quote.psychologistPercent,
        platformPercent: quote.platformPercent, status: "manual_review", createdAt: stamp});
      require("../appointments/appointmentHandlers").setEventAndNotification(tx, db, {
        appointment: {...appointment, paymentStatus: "confirmed"}, actorUid: uid, recipientUid: therapist.uid,
        type: "appointment_created", title: "Cita solicitada", message: "", requestId: id});
    }
    return {status, appointmentId: confirm?appointment.id:null};
  });
}
module.exports={settleNewBookingCredit, collection};
