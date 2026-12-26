import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "@/services/followupService";

export const appointmentPresenceQA =
  import.meta.env.VITE_ENABLE_APPOINTMENT_PRESENCE_23_QA === "true" &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "demo-lurems-followup" &&
  useEmulators;

export function getAppointmentPresence(appointmentId, mode) {
  return callFollowup("manageAppointmentPresence23", { appointmentId, mode, action: "status" });
}

export function registerAppointmentPresence(appointmentId, mode, expectedStartAtMs) {
  return callFollowup("manageAppointmentPresence23", {
    appointmentId, mode, expectedStartAtMs, action: "present",
  });
}
