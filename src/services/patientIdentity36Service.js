import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "@/services/followupService";
import { safeReturnPath } from "@/utils/returnPath";

export const patientIdentity36QA = useEmulators &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "demo-lurems-followup" &&
  import.meta.env.VITE_ENABLE_PATIENT_IDENTITY_36_QA === "true";

export function callPatientIdentity36(action, data) {
  return callFollowup("managePatientIdentity36", { ...data, action });
}

export function identityReturnPath(value) {
  const path = safeReturnPath(value, "/iniciarencuesta");
  const destination = new URL(path, "https://lurems.invalid").pathname;
  return ["/iniciarencuesta", "/encuesta", "/elegirterapeuta", "/sesiones",
    "/terapiadetail", "/dashboard"].includes(destination) ? path : "/iniciarencuesta";
}

export function identityRoute(redirect) {
  return { name: "patient-identity-qa", query: { redirect: identityReturnPath(redirect) } };
}
