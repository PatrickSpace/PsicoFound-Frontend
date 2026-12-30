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
  createFollowupGoal, recordGoalProgress, saveLongTermGoal,
  assignFollowupExercise, completeFollowupExercise, createEmotionalCheckin,
  amendManualDiaryEntry,
} = require("./src/therapy/followupHandlers");
const {
  changeAppointmentStatus,
  changeTherapyStatus,
  startRegularTherapy,
  manageAvailability,
  reserveAppointment,
  getReschedulePaymentPreview,
  manageRescheduleQA,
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
} = require("./src/support/supportHandlers");
const {setGlobalOptions} = require("firebase-functions/v2");
const {onCall} = require("./src/operations/callable");
const {defineSecret} = require("firebase-functions/params");
const {flushAffiliateRegistrations} = require("./src/onboarding/affiliateRegistration");
const AFFILIATE_BRIDGE_SECRET = defineSecret("AFFILIATE_BRIDGE_SECRET");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const {suspendInactiveAccounts} = require("./src/accounts/accountLifecycle");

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
  setPsychologistPaymentRate,
  managePsychologistBookingOffers,
} = require("./src/payments/paymentRateHandlers");
const {
  getBookingQuote,
  markPaymentSubmitted,
  requestPaymentRefundReview,
} = require("./src/payments/paymentOperationHandlers");
const {
  completePatientOnboarding,
  finalizeRegistration,
  submitPsychologistApplication,
} = require("./src/onboarding/registrationHandlers");

admin.initializeApp();

setGlobalOptions({
  maxInstances: 10,
  region: "southamerica-east1",
});

exports.flushAffiliateRegistrations = onSchedule({
  schedule: "every 5 minutes", maxInstances: 1, timeoutSeconds: 180,
  secrets: [AFFILIATE_BRIDGE_SECRET],
}, () => flushAffiliateRegistrations({
  endpoint: process.env.AFFILIATE_CRM_ENDPOINT,
  secret: AFFILIATE_BRIDGE_SECRET.value(),
}));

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

exports.setPsychologistPaymentRate = onCall(
    {minInstances: 0, timeoutSeconds: 20},
    setPsychologistPaymentRate,
);
exports.managePsychologistBookingOffers = onCall({minInstances: 0, timeoutSeconds: 20}, managePsychologistBookingOffers);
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

exports.manageAvailability = onCall(manageAvailability);
const {
  localInbox30Enabled, listNotificationCenter30, markNotificationCenter30Read,
  confirmNotificationCenter30Review, localDiaryReminders28Enabled,
  manageDiaryReminder28,
} = require("./src/notifications/inbox30");
exports.manageDiaryReminder28 = onCall(
    {localGate: localDiaryReminders28Enabled, verifiedEmailRequired: true},
    manageDiaryReminder28,
);
const inbox30Options = {localGate: localInbox30Enabled, verifiedEmailRequired: true};
exports.listNotificationCenter30 = onCall(inbox30Options, listNotificationCenter30);
exports.markNotificationCenter30Read = onCall(inbox30Options, markNotificationCenter30Read);
exports.confirmNotificationCenter30Review = onCall(inbox30Options, confirmNotificationCenter30Review);
const {localLumisEnabled} = require("./src/lumis/sessionBudget");
const {getPatientLumisBalance} = require("./src/lumis/patientBalance");
exports.getPatientLumisBalance =
  onCall({localGate: localLumisEnabled}, getPatientLumisBalance);
const {
  manageTherapyDiarySharing, readPrivacyProtectedTherapyPage,
  manageDiaryEvolution,
  getPrivacy17ContinuityLink,
} = require("./src/therapy/diaryPrivacy");
const {localPrivacyEnabled} = require("./src/accounts/privacy17Gate");
const {
  managePrivacy17Profile, managePrivacy17Professional,
} = require("./src/accounts/privacy17Lifecycle");
exports.managePrivacy17Professional =
  onCall({localGate: localPrivacyEnabled}, managePrivacy17Professional);
exports.managePrivacy17Profile = onCall({localGate: localPrivacyEnabled}, managePrivacy17Profile);
const {managePrivacy17Continuity} = require("./src/therapy/privacy17Continuity");
exports.managePrivacy17Continuity = onCall({localGate: localPrivacyEnabled}, managePrivacy17Continuity);
const {
  localAiContext28Enabled, manageAiContextConsent28, manageAiOrientation28,
} = require("./src/therapy/aiContext28");
const aiContext28Options = {localGate: localAiContext28Enabled, verifiedEmailRequired: true};
exports.manageAiContextConsent28 = onCall(aiContext28Options, manageAiContextConsent28);
exports.manageAiOrientation28 = onCall(aiContext28Options, manageAiOrientation28);
const {
  localCrisisAlerts28Enabled, manageCrisisAlertConsent28,
} = require("./src/therapy/crisisAlertConsent28");
exports.manageCrisisAlertConsent28 = onCall(
    {localGate: localCrisisAlerts28Enabled, verifiedEmailRequired: true}, manageCrisisAlertConsent28,
);
const {manageEmotionalDiaryAi} = require("./src/therapy/emotionalDiaryAi");
exports.manageEmotionalDiaryAi = onCall(
    {minInstances: 0, verifiedEmailRequired: true, secrets: [OPENAI_API_KEY]},
    manageEmotionalDiaryAi,
);
const {localAiDraft28Enabled} = require("./src/therapy/aiDraft28");
const {createDiaryHandler} = require("./src/therapy/aiOpenAiHttp28Qa");
const diaryHandler28 = createDiaryHandler({getSecret: () => OPENAI_API_KEY.value()});
exports.manageAiDraft28 = onCall(
    {localGate: localAiDraft28Enabled, verifiedEmailRequired: true,
      secrets: [OPENAI_API_KEY]}, diaryHandler28,
);
const {localAiSummary28Enabled, manageAiSummary28} = require("./src/therapy/aiSummary28");
exports.manageAiSummary28 = onCall(
    {localGate: localAiSummary28Enabled, verifiedEmailRequired: true}, manageAiSummary28,
);
const {localAiShare28Enabled, manageAiShare28} = require("./src/therapy/aiShare28");
exports.manageAiShare28 = onCall(
    {localGate: localAiShare28Enabled, verifiedEmailRequired: true}, manageAiShare28,
);
exports.manageDiaryEvolution =
  onCall({localGate: localPrivacyEnabled}, manageDiaryEvolution);
exports.manageTherapyDiarySharing = onCall({localGate: localPrivacyEnabled}, manageTherapyDiarySharing);
exports.readPrivacyProtectedTherapyPage = onCall({localGate: localPrivacyEnabled}, readPrivacyProtectedTherapyPage);
exports.getPrivacy17ContinuityLink = onCall({localGate: localPrivacyEnabled}, getPrivacy17ContinuityLink);
exports.getTherapySharedSummary = onCall(getTherapySharedSummary);
exports.getTherapySharedHistory = onCall(getTherapySharedHistory);
exports.createFollowupGoal = onCall(createFollowupGoal);
exports.recordGoalProgress = onCall(recordGoalProgress);
exports.saveLongTermGoal = onCall(saveLongTermGoal);
exports.assignFollowupExercise = onCall(assignFollowupExercise);
exports.completeFollowupExercise = onCall(completeFollowupExercise);
exports.createEmotionalCheckin = onCall(createEmotionalCheckin);
exports.amendManualDiaryEntry =
  onCall({localGate: localPrivacyEnabled}, amendManualDiaryEntry);
exports.reserveAppointment = onCall(
    {minInstances: 0, timeoutSeconds: 30},
    reserveAppointment,
);
exports.manageRescheduleQA = onCall({minInstances: 0, timeoutSeconds: 20}, (request) => manageRescheduleQA(request));
exports.getReschedulePaymentPreview = onCall({minInstances: 0, timeoutSeconds: 20}, getReschedulePaymentPreview);
exports.rescheduleAppointment = onCall(
    {minInstances: 0, timeoutSeconds: 30},
    rescheduleAppointment,
);
const {localPresence23Enabled, manageAppointmentPresence23} =
  require("./src/appointments/presence23");
exports.manageAppointmentPresence23 = onCall(
    {localGate: localPresence23Enabled, verifiedEmailRequired: true},
    manageAppointmentPresence23,
);
const {localClosure23Enabled} = require("./src/appointments/closure23Gate");
const {manageAppointmentClosure23} = require("./src/appointments/closure23");
exports.manageAppointmentClosure23 = onCall(
    {localGate: localClosure23Enabled, verifiedEmailRequired: true},
    manageAppointmentClosure23,
);
exports.changeAppointmentStatus = onCall(
    {minInstances: 0, timeoutSeconds: 30},
    changeAppointmentStatus,
);
exports.updateAppointmentDetails = onCall(
    {minInstances: 0, timeoutSeconds: 30},
    updateAppointmentDetails,
);
exports.startRegularTherapy = onCall(startRegularTherapy);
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

exports.getPatientCareGuide = onCall({minInstances: 0}, getPatientCareGuide);
exports.savePatientCareGuide = onCall({minInstances: 0}, savePatientCareGuide);

// Production operates without a payment-provider connection. Expiry and admin tasks are autonomous.
const {getFirestore: operationalDb} = require("firebase-admin/firestore");

const {runPaymentMaintenance} = require("./src/payments/paymentAutomation");

exports.maintainPaymentReservations = onSchedule({schedule: "every 1 minutes", timeZone: "America/Lima", minInstances: 0, maxInstances: 1, concurrency: 1, timeoutSeconds: 540}, async () => {
  // Demo-only extension; the established production maintenance path remains identical.
  if (require("./src/payments/rescheduleCredit").rescheduleCreditEnabled() &&
      require("./src/payments/reschedulePenalty").reschedulePreviewEnabled()) {
    await require("./src/payments/rescheduleCreditInbox").scheduledDemoRecovery(operationalDb());
  }
  return runPaymentMaintenance(operationalDb(), null, null);
});

exports.refreshOwnPaymentReservation = onCall({minInstances: 0, timeoutSeconds: 20}, require("./src/payments/paymentAutomation").refreshOwnPaymentReservation);

const patientTerms35 = require("./src/accounts/patientTerms35");
if (patientTerms35.registerPatientTerms35()) {
  exports.managePatientTerms35 = onCall(
      {minInstances: 0}, patientTerms35.managePatientTerms35,
  );
}

const informedConsent35 = require("./src/accounts/informedConsent35Qa");
if (informedConsent35.register()) {
  exports.manageInformedConsent35Qa = onCall(
      {minInstances: 0}, informedConsent35.manageInformedConsent35Qa,
  );
}

const identity36 = require("./src/accounts/patientIdentity36");
if (identity36.registerIdentity36()) {
  exports.managePatientIdentity36 = onCall(
      {minInstances: 0}, identity36.managePatientIdentity36,
  );
  const {onRequest} = require("firebase-functions/v2/https");
  exports.diditIdentity36CallbackTest = onRequest(
      {minInstances: 0}, require("./src/accounts/diditIdentity36Callback").handle,
  );
}

if (require("./src/onboarding/formalization37Qa").registerFormalization37Qa()) {
  const agreement37 = require("./src/onboarding/formalization37Agreement");
  exports.manageFormalization37Agreement = onCall(
      {minInstances: 0}, agreement37.manageFormalization37Agreement,
  );
  exports.getFormalization37Meeting = onCall(
      {minInstances: 0}, agreement37.getFormalization37Meeting,
  );
}
