import { getFunctions, httpsCallable } from "firebase/functions";
import { app } from "@/plugins/Firebase/firebase";
import { shouldRouteToAdmin, ADMIN_MOVED_PATH } from "@/utils/adminPortal";

const FUNCTIONS_REGION = "southamerica-east1";
const functions = getFunctions(app, FUNCTIONS_REGION);

const finalizeRegistrationCallable = httpsCallable(
  functions,
  "finalizeRegistration"
);
const finalizeReferralRegistrationQaCallable = httpsCallable(functions, "finalizeReferralRegistrationQa");

function usesReferralQa(data) {
  return typeof data.referral === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(data.referral) &&
    typeof window !== "undefined" &&
    window.location.hostname === "psico-found-frontend.vercel.app";
}

const completePatientOnboardingCallable = httpsCallable(
  functions,
  "completePatientOnboarding"
);
const submitPsychologistApplicationCallable = httpsCallable(
  functions,
  "submitPsychologistApplication"
);
export const REGISTRATION_INTENTS = {
  PATIENT: "patient",
  PSYCHOLOGIST: "psychologist",
};

export const REGISTRATION_INTENT_STORAGE_KEY =
  "lurems-registration-intent";

export async function finalizeRegistration(data = {}) {
  const finalize = usesReferralQa(data) ? finalizeReferralRegistrationQaCallable : finalizeRegistrationCallable;
  const result = await finalize(data);
  return result.data;
}

export async function completePatientOnboarding(data = {}) {
  const result = await completePatientOnboardingCallable(data);
  return result.data;
}

export async function submitPsychologistApplication(data = {}) {
  const result = await submitPsychologistApplicationCallable(data);
  return result.data;
}

export function getBlockingOnboardingRoute(profile = {}) {
  if (!profile.registrationIntent || profile.onboardingStatus === "complete") {
    return "";
  }

  return profile.registrationIntent === REGISTRATION_INTENTS.PSYCHOLOGIST
    ? "/onboarding/psicologo"
    : "/onboarding/paciente";
}

export function getPostAuthenticationRoute(profile = {}) {
  if (shouldRouteToAdmin(profile)) return ADMIN_MOVED_PATH;
  const blockingRoute = getBlockingOnboardingRoute(profile);

  if (blockingRoute) {
    return blockingRoute;
  }

  if (
    profile.registrationIntent === REGISTRATION_INTENTS.PSYCHOLOGIST &&
    profile.professionalAccessStatus === "pending"
  ) {
    return "/onboarding/psicologo/pendiente";
  }

  if (
    profile.registrationIntent === REGISTRATION_INTENTS.PSYCHOLOGIST &&
    profile.professionalAccessStatus === "rejected"
  ) {
    return "/onboarding/psicologo";
  }

  if (
    profile.registrationIntent === REGISTRATION_INTENTS.PSYCHOLOGIST &&
    profile.professionalAccessStatus === "approved"
  ) {
    return "/psicologo/sesiones";
  }

  if (
    Array.isArray(profile.roles) &&
    profile.roles.includes("psychologist") &&
    !profile.roles.includes("patient")
  ) {
    return "/psicologo/sesiones";
  }

  return "/dashboard";
}

export function isEmailVerificationRequired(error) {
  return error?.code === "functions/failed-precondition" &&
    error.details?.reason === "email-verification-required";
}

export function getCallableErrorMessage(
  error,
  fallback = "No pudimos completar la operación."
) {
  const detailsMessage =
    typeof error?.details === "string"
      ? error.details
      : error?.details?.message;
  const message = (
    detailsMessage ||
    error?.message?.replace(/^Firebase:\s*/i, "") ||
    ""
  ).trim();
  const normalizedMessage = message.toLowerCase();

  if (
    !message ||
    ["internal", "unknown", "functions/internal"].includes(normalizedMessage)
  ) {
    return fallback;
  }

  return message;
}
