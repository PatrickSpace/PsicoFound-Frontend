/* eslint-disable max-len */
const {
  getPatientCareGuide, savePatientCareGuide,
} = require("./src/onboarding/patientCareHandlers");
const admin = require("firebase-admin");
const {
  getProfessionalSetup, updateProfessionalSetup, saveProductGuide,
} = require("./src/onboarding/setupHandlers");
const {
  getTherapySharedHistory, getTherapySharedSummary,
  createFollowupGoal, recordGoalProgress,
  assignFollowupExercise, completeFollowupExercise, createEmotionalCheckin,
} = require("./src/therapy/followupHandlers");
const {
  changeAppointmentStatus,
  changeTherapyStatus,
  manageAvailability,
  reserveAppointment,
  rescheduleAppointment,
  updateAppointmentDetails,
} = require("./src/appointments/appointmentHandlers");
const {
  exportOwnData,
  requestAccountDeletion,
  suspendOwnAccount,
  reactivateOwnAccount,
  updateOwnProfile,
  getAccountAccessStatus,
  acceptCurrentConsent,
  syncOwnAuthEmail,
} = require("./src/accounts/accountHandlers");
const {
  createSupportRequest,
  respondSupportRequest,
} = require("./src/support/supportHandlers");
const {setGlobalOptions} = require("firebase-functions/v2");
const {onCall} = require("./src/operations/callable");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const {suspendInactiveAccounts} = require("./src/accounts/accountLifecycle");
const {
  diagnoseAccountDeletion, authorizeAccountDeletion, executeAccountDeletion,
} = require("./src/accounts/privacyHandlers");
const {
  resetProfileChatConversation,
  confirmProfileSummary,
  startProfileChatConversation,
  sendProfileChatMessage,
  updateProfilePreferences,
} = require("./src/chat/profileChatHandlers");
const {OPENAI_API_KEY} = require("./src/config");
const {
  getRecommendedTherapists,
} = require("./src/matching/recommendTherapists");
const {
  savePaymentRate,
  setPsychologistPaymentRate,
} = require("./src/payments/paymentRateHandlers");
const {
  getBookingQuote,
  markPaymentSubmitted,
  requestPaymentRefundReview,
  reviewPaymentOperation,
  expirePaymentReservation, recordProfessionalTransfer,
} = require("./src/payments/paymentOperationHandlers");
const {
  completePatientOnboarding,
  finalizeRegistration,
  reviewPsychologistApplication,
  submitPsychologistApplication,
} = require("./src/onboarding/registrationHandlers");
const {
  acknowledgeOperationalAlert,
} = require("./src/operations/operationalAlerts");

admin.initializeApp();

setGlobalOptions({
  maxInstances: 10,
  region: "southamerica-east1",
});

exports.getProfessionalSetup = onCall({minInstances: 0}, getProfessionalSetup);
exports.updateProfessionalSetup = onCall(
    {minInstances: 0}, updateProfessionalSetup,
);
exports.saveProductGuide = onCall({minInstances: 0}, saveProductGuide);

exports.sendProfileChatMessage = onCall(
    {
      minInstances: 0,
      secrets: [OPENAI_API_KEY],
      timeoutSeconds: 60,
    },
    sendProfileChatMessage,
);

exports.startProfileChatConversation = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    startProfileChatConversation,
);

exports.resetProfileChatConversation = onCall(
    {
      minInstances: 0,
      timeoutSeconds: 20,
    },
    resetProfileChatConversation,
);

exports.updateProfilePreferences = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    updateProfilePreferences,
);

exports.confirmProfileSummary = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    confirmProfileSummary,
);

exports.getRecommendedTherapists = onCall(
    {
      minInstances: 0,
      timeoutSeconds: 20,
    },
    getRecommendedTherapists,
);

exports.finalizeRegistration = onCall(
    {
      minInstances: 0,
      timeoutSeconds: 20,
    },
    finalizeRegistration,
);

exports.completePatientOnboarding = onCall(
    {
      minInstances: 0,
      timeoutSeconds: 20,
    },
    completePatientOnboarding,
);

exports.submitPsychologistApplication = onCall(
    {
      verifiedEmailRequired: true,
      minInstances: 0,
      timeoutSeconds: 20,
    },
    submitPsychologistApplication,
);

exports.reviewPsychologistApplication = onCall(
    {
      minInstances: 0,
      timeoutSeconds: 30,
    },
    reviewPsychologistApplication,
);

exports.savePaymentRate = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    savePaymentRate,
);

exports.setPsychologistPaymentRate = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    setPsychologistPaymentRate,
);
exports.getBookingQuote = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    getBookingQuote,
);
exports.markPaymentSubmitted = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    markPaymentSubmitted,
);
exports.requestPaymentRefundReview = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    requestPaymentRefundReview,
);
exports.reviewPaymentOperation = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    reviewPaymentOperation,
);
exports.acknowledgeOperationalAlert = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    acknowledgeOperationalAlert,
);

exports.manageAvailability = onCall(manageAvailability);
exports.getTherapySharedSummary = onCall(getTherapySharedSummary);
exports.getTherapySharedHistory = onCall(getTherapySharedHistory);
exports.createFollowupGoal = onCall(createFollowupGoal);
exports.recordGoalProgress = onCall(recordGoalProgress);
exports.assignFollowupExercise = onCall(assignFollowupExercise);
exports.completeFollowupExercise = onCall(completeFollowupExercise);
exports.createEmotionalCheckin = onCall(createEmotionalCheckin);
exports.reserveAppointment = onCall(
    {minInstances: 0, timeoutSeconds: 30},
    reserveAppointment,
);
exports.rescheduleAppointment = onCall(
    {minInstances: 0, timeoutSeconds: 30},
    rescheduleAppointment,
);
exports.changeAppointmentStatus = onCall(
    {minInstances: 0, timeoutSeconds: 30},
    changeAppointmentStatus,
);
exports.updateAppointmentDetails = onCall(
    {minInstances: 0, timeoutSeconds: 30},
    updateAppointmentDetails,
);
exports.changeTherapyStatus = onCall(
    {minInstances: 0, timeoutSeconds: 30},
    changeTherapyStatus,
);
exports.updateOwnProfile = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    updateOwnProfile,
);
exports.getAccountAccessStatus = onCall(getAccountAccessStatus);
exports.acceptCurrentConsent = onCall(acceptCurrentConsent);
exports.syncOwnAuthEmail = onCall(syncOwnAuthEmail);
exports.exportOwnData = onCall(
    {minInstances: 0, timeoutSeconds: 30},
    exportOwnData,
);
exports.requestAccountDeletion = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    requestAccountDeletion,
);
exports.reactivateOwnAccount = onCall(
    {minInstances: 0, timeoutSeconds: 20}, reactivateOwnAccount,
);
exports.suspendInactiveAccounts = onSchedule(
    {schedule: "0 4 * * *", timeZone: "America/Lima", maxInstances: 1,
      timeoutSeconds: 540, retryCount: 0}, suspendInactiveAccounts,
);
exports.suspendOwnAccount = onCall(
    {minInstances: 0, timeoutSeconds: 20}, suspendOwnAccount,
);
exports.createSupportRequest = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    createSupportRequest,
);
exports.respondSupportRequest = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    respondSupportRequest,
);

exports.diagnoseAccountDeletion = onCall(diagnoseAccountDeletion);
exports.authorizeAccountDeletion = onCall(authorizeAccountDeletion);
exports.executeAccountDeletion = onCall(
    {timeoutSeconds: 120}, executeAccountDeletion,
);

exports.expirePaymentReservation = onCall(expirePaymentReservation);
exports.recordProfessionalTransfer = onCall(recordProfessionalTransfer);

const {
  updateUserByAdmin, updateProfessionalByAdmin,
  getAdministrativeAccountRequests, getPaymentOperationContext,
} = require("./src/accounts/adminHandlers");
exports.updateUserByAdmin = onCall(updateUserByAdmin);
exports.updateProfessionalByAdmin = onCall(updateProfessionalByAdmin);
exports.getAdministrativeAccountRequests =
  onCall(getAdministrativeAccountRequests);
exports.getPaymentOperationContext = onCall(getPaymentOperationContext);

const {
  saveLegalDraft, publishLegalDraft,
} = require("./src/accounts/legalHandlers");
exports.saveLegalDraft = onCall(
    {minInstances: 0, timeoutSeconds: 30}, saveLegalDraft,
);
exports.publishLegalDraft = onCall(
    {minInstances: 0, timeoutSeconds: 30}, publishLegalDraft,
);

exports.getPatientCareGuide = onCall({minInstances: 0}, getPatientCareGuide);
exports.savePatientCareGuide = onCall({minInstances: 0}, savePatientCareGuide);

// Production operates without a payment-provider connection. Expiry and admin tasks are autonomous.
const {getFirestore: operationalDb} = require("firebase-admin/firestore");
const {onDocumentWritten} = require("firebase-functions/v2/firestore");
const {runPaymentMaintenance} = require("./src/payments/paymentAutomation");
const {getAdminOperationsOverview, updateAdminTask, getAdminTaskHistory, getAdminAffectedAppointments, syncSource} = require("./src/operations/adminTasks");
exports.maintainPaymentReservations = onSchedule({schedule: "every 1 minutes", timeZone: "America/Lima", minInstances: 0, maxInstances: 1, concurrency: 1, timeoutSeconds: 540}, async () => runPaymentMaintenance(operationalDb(), null, null));
exports.getAdminOperationsOverview = onCall({minInstances: 0, timeoutSeconds: 30}, getAdminOperationsOverview);
exports.updateAdminTask = onCall({minInstances: 0, timeoutSeconds: 20}, updateAdminTask);
exports.getAdminTaskHistory = onCall({minInstances: 0, timeoutSeconds: 20}, getAdminTaskHistory);
exports.getAdminAffectedAppointments = onCall({minInstances: 0, timeoutSeconds: 20}, getAdminAffectedAppointments);
for (const collection of ["payment_operations", "professional_obligations", "support_requests", "operational_alerts", "therapists", "account_requests", "psychologist_requests"]) {
  const name = `syncTasks_${collection}`;
  exports[name] = onDocumentWritten({document: `${collection}/{id}`, minInstances: 0, maxInstances: 3, concurrency: 5, retry: true}, (event) => syncSource(operationalDb(), collection, event.params.id));
}
exports.syncTasks_professionalAccount = onDocumentWritten({document: "users/{uid}", minInstances: 0, maxInstances: 3, concurrency: 5, retry: true}, async (event) => {
  const before = event.data.before.data() || {}; const after = event.data.after.data() || {};
  if (before.accountStatus === after.accountStatus && event.data.before.exists === event.data.after.exists) return;
  const profiles = await operationalDb().collection("therapists").where("uid", "==", event.params.uid).get();
  for (const doc of profiles.docs) await syncSource(operationalDb(), "therapists", doc.id);
});
exports.syncTasks_appointment = onDocumentWritten({document: "citas/{id}", minInstances: 0, maxInstances: 3, concurrency: 5, retry: true}, async (event) => {
  const ids = new Set([event.data.before.data()?.terapeutaId, event.data.after.data()?.terapeutaId].filter(Boolean));
  for (const id of ids) await syncSource(operationalDb(), "therapists", id);
});
exports.recordProfessionalRecovery = onCall({minInstances: 0, timeoutSeconds: 20}, require("./src/payments/paymentOperationHandlers").recordProfessionalRecovery);

exports.cancelAdminReservation = onCall({minInstances: 0, timeoutSeconds: 30}, require("./src/appointments/appointmentHandlers").cancelAdminReservation);

exports.refreshOwnPaymentReservation = onCall({minInstances: 0, timeoutSeconds: 20}, require("./src/payments/paymentAutomation").refreshOwnPaymentReservation);

// Additional calendar and provider APIs share the current application controls.
const schedulingHandlers = require("./src/scheduling/schedulingHandlers");
for (const name of ["getTherapistCalendar", "projectAvailability",
  "listAvailability", "closeAvailability", "mutateAppointment",
  "cancelAppointment"]) {
  exports[name] = onCall({timeoutSeconds: 60, verifiedEmailRequired: true},
      schedulingHandlers[name]);
}
exports.sendAppointmentReminders = onSchedule(
    {schedule: "every 5 minutes", timeoutSeconds: 120},
    schedulingHandlers.sendAppointmentReminders,
);
const marketplaceHandlers = require("./src/payments/paymentHandlers");
const {onRequest, HttpsError} = require("firebase-functions/v2/https");
const {CULQI_SECRET_KEY, PAYMENT_TOKEN_ENCRYPTION_KEY,
  MERCADO_PAGO_ACCESS_TOKEN, MERCADO_PAGO_CLIENT_SECRET,
  MERCADO_PAGO_WEBHOOK_SECRET} = require("./src/payments/config/paymentConfig");
const isolatedProvider = process.env.FUNCTIONS_EMULATOR === "true" &&
  /^demo-/.test(process.env.GCLOUD_PROJECT || "");
const providerSecrets = isolatedProvider ? [] : process.env.PAYMENT_PROVIDER === "culqi" ?
  [CULQI_SECRET_KEY, PAYMENT_TOKEN_ENCRYPTION_KEY] :
  process.env.PAYMENT_PROVIDER === "mercado_pago" ?
    [MERCADO_PAGO_ACCESS_TOKEN, MERCADO_PAGO_CLIENT_SECRET,
      MERCADO_PAGO_WEBHOOK_SECRET, PAYMENT_TOKEN_ENCRYPTION_KEY] : [];
const {requirePatientAccess} = require("./src/accounts/accessPolicy");
const patientProviderMethods = new Set(["createBookingHold", "createBookingPayment",
  "listCulqiCards", "saveCulqiCard", "completeCulqiCard3DS", "removeCulqiCard",
  "completeCulqiPayment3DS", "getBookingPaymentStatus", "listMyPaymentBookings",
  "requestBookingRefund", "simulatePaymentEvent"]);
for (const name of ["createPaymentAccountConnection",
  "createMercadoPagoAuthorizationUrl", "getPaymentAccountStatus",
  "updatePsychologistPaymentSettings", "disconnectPaymentAccount",
  "savePsychologistPayoutAccount", "listCulqiCards", "saveCulqiCard",
  "completeCulqiCard3DS", "removeCulqiCard", "completeCulqiPayment3DS",
  "createBookingHold", "createBookingPayment", "getBookingPaymentStatus",
  "listMyPaymentBookings", "expireBookingHold", "cancelBooking",
  "requestBookingRefund", "simulatePaymentEvent"]) {
  const providerOperation = async (request) => {
    if (patientProviderMethods.has(name)) await requirePatientAccess(request);
    if (name === "createBookingHold" && request.data?.shareSurveyHistoryConsent !== true) {
      throw new HttpsError("failed-precondition", "Autoriza compartir el resumen y el historial antes de reservar.");
    }
    return marketplaceHandlers[name](request);
  };
  Object.defineProperty(providerOperation, "name", {value: name});
  exports[name] = onCall({timeoutSeconds: 60, secrets: providerSecrets,
    verifiedEmailRequired: true}, providerOperation);
}
exports.culqiWebhook = onRequest({timeoutSeconds: 30, secrets: providerSecrets},
    marketplaceHandlers.culqiWebhook);
exports.mercadoPagoWebhook = onRequest({timeoutSeconds: 30,
  secrets: providerSecrets}, marketplaceHandlers.mercadoPagoWebhook);
exports.mercadoPagoOAuthCallback = onRequest({timeoutSeconds: 60,
  secrets: providerSecrets}, marketplaceHandlers.mercadoPagoOAuthCallback);
exports.expirePendingBookingHolds = onSchedule(
    {schedule: "every 1 minutes", timeoutSeconds: 60, secrets: providerSecrets},
    async () => {
      if (process.env.PAYMENT_PROVIDER) {
        await marketplaceHandlers.expirePendingBookingHolds();
      }
    },
);
exports.reconcilePayments = onSchedule(
    {schedule: "every 15 minutes", timeoutSeconds: 120, secrets: providerSecrets},
    async () => {
      if (process.env.PAYMENT_PROVIDER) await marketplaceHandlers.reconcilePayments();
    },
);

const {defineSecret} = require("firebase-functions/params");
const {logger: reviewEmailLogger} = require("firebase-functions");
const {createReviewEmailWorker} = require("./src/onboarding/reviewEmail/queue");
const {createResendTransport, createFakeTransport} = require("./src/onboarding/reviewEmail/transport");
const resendApiKey = defineSecret("RESEND_API_KEY");
const sendReviewEmail = process.env.PROFESSIONAL_EMAIL_TRANSPORT === "resend";
const reviewEmailEmulator = process.env.FUNCTIONS_EMULATOR === "true";

exports.deliverProfessionalReviewEmails = onSchedule({
  schedule: "every 1 minutes",
  minInstances: 0,
  maxInstances: 1,
  concurrency: 1,
  retryCount: 0,
  timeoutSeconds: 300,
  secrets: sendReviewEmail && !reviewEmailEmulator ? [resendApiKey] : [],
}, async () => {
  const from = process.env.PROFESSIONAL_EMAIL_FROM;
  const origin = process.env.PROFESSIONAL_EMAIL_APP_ORIGIN;
  const domain = process.env.PROFESSIONAL_EMAIL_DOMAIN;
  const isolated = isolatedProvider && process.env.FIRESTORE_EMULATOR_HOST &&
    process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (reviewEmailEmulator ? !isolated : !sendReviewEmail) return;
  const key = isolated ? "" : resendApiKey.value();
  const senderDomain = from?.match(/^(?:[^<>]+ <)?[^@<>\s]+@([^<>\s]+)>?$/)?.[1];
  let validOrigin = false;
  try {
    const url = new URL(origin);
    validOrigin = url.protocol === "https:" && url.href === `${url.origin}/`;
  } catch {
    // Invalid or missing configuration leaves the queue available for future processing.
  }
  if (!isolated && (!key || !domain || senderDomain?.toLowerCase() !== domain.toLowerCase() || !validOrigin)) {
    reviewEmailLogger.error("Professional review email configuration incomplete");
    return;
  }
  await createReviewEmailWorker({
    db: operationalDb(),
    getUser: (uid) => admin.auth().getUser(uid),
    from: isolated ? "Lurems <profesional@example.test>" : from,
    origin: isolated ? "https://app.lurems.lat" : origin,
    send: isolated ? createFakeTransport().send : createResendTransport(key),
    logger: reviewEmailLogger,
  }).drain();
});
