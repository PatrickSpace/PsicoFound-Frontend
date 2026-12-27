import { useEmulators } from "@/plugins/Firebase/firebase";
import { callFollowup } from "@/services/followupService";
import { safeReturnPath } from "@/utils/returnPath";

export const patientTerms35QA = useEmulators &&
  import.meta.env.VITE_FIREBASE_PROJECT_ID === "demo-lurems-followup" &&
  import.meta.env.VITE_ENABLE_PATIENT_TERMS_35_QA === "true";

export function callPatientTerms35(action, data) {
  return callFollowup("managePatientTerms35", { ...data, action });
}

export function termsReturnPath(value) {
  const path = safeReturnPath(value, "/dashboard");
  const destination = new URL(path, "https://lurems.invalid").pathname;
  return ["/iniciarencuesta", "/encuesta", "/elegirterapeuta", "/sesiones", "/dashboard",
    "/terapiadetail", "/configuracion"].includes(destination) ? path : "/dashboard";
}

export function termsRoute(value) {
  return { name: "patient-terms-35-qa", query: { redirect: termsReturnPath(value) } };
}
