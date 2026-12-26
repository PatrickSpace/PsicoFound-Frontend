import { appointmentPresenceQA } from "@/services/appointmentPresenceService";
import { callFollowup } from "@/services/followupService";

export const appointmentClosureQA = appointmentPresenceQA &&
  import.meta.env.VITE_ENABLE_APPOINTMENT_CLOSURE_23_QA === "true";

export function manageAppointmentClosure(appointmentId, mode, action, version) {
  return callFollowup("manageAppointmentClosure23", {
    appointmentId, mode, action, ...(action === "declare" ? { expectedVersion: version } : {}),
  });
}
