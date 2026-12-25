import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "@/services/followupService";

export const notificationCenterQA =
  import.meta.env.VITE_ENABLE_NOTIFICATION_CENTER_30_QA === "true" &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "demo-lurems-followup" &&
  useEmulators;

export function listNotificationCenter(mode, { priority, cursor } = {}) {
  return callFollowup("listNotificationCenter30", {
    mode, ...(priority ? { priority } : {}), ...(cursor ? { cursor } : {}),
  });
}

export function markNotificationCenterRead(mode, id) {
  return callFollowup("markNotificationCenter30Read", { mode, id });
}

export function confirmNotificationCenterReview(mode, id) {
  return callFollowup("confirmNotificationCenter30Review", { mode, id });
}
