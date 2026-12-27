import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "@/services/followupService";

export const professionalSettlement33QA = useEmulators &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "demo-lurems-followup" &&
  import.meta.env.VITE_ENABLE_PROFESSIONAL_SETTLEMENT_33_QA === "true";

export function getProfessionalSettlement(action, details = {}) {
  return callFollowup("getProfessionalSettlement33Qa", { ...details, action });
}
