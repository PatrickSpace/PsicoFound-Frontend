import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "@/services/followupService";

export const appointmentAbsenceQA = useEmulators &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "demo-lurems-followup" &&
  import.meta.env.VITE_ENABLE_APPOINTMENT_ABSENCE_23_QA === "true";

export function getAppointmentAbsenceChoice(operationId) {
  return callFollowup("manageAppointmentAbsence23Qa", { action: "patient_status", operationId });
}

export function registerAppointmentAbsenceChoice(operationId, version, choice) {
  return callFollowup("manageAppointmentAbsence23Qa", { action: "choose", operationId, version, choice });
}
