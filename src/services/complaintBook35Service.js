import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "@/services/followupService";

export const complaintBook35QA = useEmulators &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "demo-lurems-followup" &&
  import.meta.env.VITE_ENABLE_COMPLAINT_BOOK_35_QA === "true";

export function submitComplaintBook35(requestId, form) {
  return callFollowup("manageComplaintBook35", {
    action: "submit", requestId, form, acknowledged: true,
  });
}
