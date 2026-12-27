import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "@/services/followupService";

export const caseCenter34QA = useEmulators &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "demo-lurems-followup" &&
  import.meta.env.VITE_ENABLE_CASE_34_QA === "true";

export function callCaseCenter34(mode, action, data) {
  return callFollowup("manageCase34Qa", { ...data, mode, action });
}
