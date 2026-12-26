import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "@/services/followupService";

export const therapyDiaryPrivacyQA = useEmulators &&
  /^demo-[a-z0-9-]+$/.test(import.meta.env.VITE_FIREBASE_PROJECT_ID || "") &&
  import.meta.env.VITE_ENABLE_PRIVACY_17_QA === "true";

export const manualDiaryQA = therapyDiaryPrivacyQA &&
  import.meta.env.VITE_ENABLE_DIARY_28_QA === "true";

export function manageTherapyDiarySharing(therapyId, action, options = {}) {
  return callFollowup("manageTherapyDiarySharing", { therapyId, action, ...options });
}

export function getPrivacy17ContinuityLink(therapyId) {
  return callFollowup("getPrivacy17ContinuityLink", { therapyId });
}

export const diaryEvolutionQA = manualDiaryQA &&
  import.meta.env.VITE_ENABLE_DIARY_EVOLUTION_QA === "true";

export function manageDiaryEvolution(therapyId, action, options = {}) {
  return callFollowup("manageDiaryEvolution", { therapyId, action, ...options });
}

export function getPatientLumisBalance(therapyId) {
  return callFollowup("getPatientLumisBalance", { therapyId });
}

export const aiContext28QA = manualDiaryQA &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "demo-lurems-followup" &&
  import.meta.env.VITE_ENABLE_AI_CONTEXT_28_QA === "true";

export function manageAiContextConsent28(therapyId, action, options = {}) {
  return callFollowup("manageAiContextConsent28", { therapyId, action, ...options });
}

export function manageAiOrientation28(therapyId, action, options = {}) {
  return callFollowup("manageAiOrientation28", { therapyId, action, ...options });
}

export const aiDraft28QA = aiContext28QA &&
  import.meta.env.VITE_ENABLE_AI_DRAFT_28_QA === "true";

export function manageAiDraft28(therapyId, action, options = {}) {
  return callFollowup("manageAiDraft28", { therapyId, action, ...options });
}

export const aiSummary28QA = aiDraft28QA &&
  import.meta.env.VITE_ENABLE_AI_SUMMARY_28_QA === "true";

export function manageAiSummary28(therapyId, action, options = {}) {
  return callFollowup("manageAiSummary28", { therapyId, action, ...options });
}
