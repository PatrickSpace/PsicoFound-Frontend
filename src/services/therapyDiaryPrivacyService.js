import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "@/services/followupService";

export const therapyDiaryPrivacyQA = useEmulators &&
  /^demo-[a-z0-9-]+$/.test(import.meta.env.VITE_FIREBASE_PROJECT_ID || "") &&
  import.meta.env.VITE_ENABLE_PRIVACY_17_QA === "true";

export const manualDiaryQA = therapyDiaryPrivacyQA &&
  import.meta.env.VITE_ENABLE_DIARY_28_QA === "true";

export async function manageTherapyDiarySharing(therapyId, action, options = {}) {
  const result = await callFollowup("manageTherapyDiarySharing", { therapyId, action, ...options });
  if (action === "withdraw" || action === "share") notifyAiSharingChange();
  return result;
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

export async function manageAiContextConsent28(therapyId, action, options = {}) {
  const result = await callFollowup("manageAiContextConsent28", { therapyId, action, ...options });
  if (action === "revoke" || action === "grant") notifyAiSharingChange();
  return result;
}

export function manageAiOrientation28(therapyId, action, options = {}) {
  return callFollowup("manageAiOrientation28", { therapyId, action, ...options });
}

export const aiDraft28QA = aiContext28QA &&
  import.meta.env.VITE_ENABLE_AI_DRAFT_28_QA === "true";

export const aiDraftBalance28QA = aiDraft28QA &&
  import.meta.env.VITE_ENABLE_AI_DRAFT_BALANCE_28_QA === "true";

export function manageAiDraft28(therapyId, action, options = {}) {
  return callFollowup("manageAiDraft28", { therapyId, action, ...options });
}

export const aiSummary28QA = aiDraft28QA &&
  import.meta.env.VITE_ENABLE_AI_SUMMARY_28_QA === "true";

export function manageAiSummary28(therapyId, action, options = {}) {
  return callFollowup("manageAiSummary28", { therapyId, action, ...options });
}

export const aiShare28QA = aiSummary28QA &&
  import.meta.env.VITE_ENABLE_AI_SHARE_28_QA === "true";

export function manageAiShare28(therapyId, action, options = {}) {
  return callFollowup("manageAiShare28", { therapyId, action, ...options });
}

export function aiSharingChannel() {
  return aiShare28QA && typeof BroadcastChannel === "function"
    ? new BroadcastChannel("lurems-ai-sharing-qa")
    : null;
}

export function notifyAiSharingChange() {
  const channel = aiSharingChannel();
  channel?.postMessage("changed");
  channel?.close();
}

export const crisisAlerts28QA = aiDraft28QA &&
  import.meta.env.VITE_ENABLE_NOTIFICATION_CENTER_30_QA === "true" &&
  import.meta.env.VITE_ENABLE_AI_DRAFT_ALERTS_28_QA === "true";

export function manageCrisisAlertConsent28(therapyId, action, options = {}) {
  return callFollowup("manageCrisisAlertConsent28", { therapyId, action, ...options });
}
