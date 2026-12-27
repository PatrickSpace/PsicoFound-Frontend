import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "./followupService";

export const formalization37QA = useEmulators &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "demo-lurems-followup" &&
  import.meta.env.VITE_ENABLE_FORMALIZATION_37_QA === "true";

export function callAgreement37(action, fields) {
  return callFollowup("manageFormalization37Agreement", { ...fields, action });
}
