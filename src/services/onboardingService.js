import { getFunctions, httpsCallable } from "firebase/functions";
import { app, auth } from "@/plugins/Firebase/firebase";

const FUNCTIONS_REGION = "southamerica-east1";
const functions = getFunctions(app, FUNCTIONS_REGION);

const finalizeRegistrationCallable = httpsCallable(
  functions,
  "finalizeRegistration"
);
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

const REGISTRATION_INTENT_STORAGE_KEY = "lurems-registration-intent";

export function readRegistrationIntent(uid) {
  try {
    // Older values lack an owner, so the active user will select their profile.
    sessionStorage.removeItem(REGISTRATION_INTENT_STORAGE_KEY);
    const intent = sessionStorage.getItem(`${REGISTRATION_INTENT_STORAGE_KEY}:${uid}`);
    return Object.values(REGISTRATION_INTENTS).includes(intent) ? intent : "";
  } catch {
    return "";
  }
}

export function rememberRegistrationIntent(uid, intent) {
  try {
    const key = `${REGISTRATION_INTENT_STORAGE_KEY}:${uid}`;
    if (intent) sessionStorage.setItem(key, intent);
    else sessionStorage.removeItem(key);
  } catch {
    // Registration still works when browser storage is unavailable.
  }
}

export async function finalizeRegistration(data = {}) {
  const result = await finalizeRegistrationCallable({...data, sessionUid: auth.currentUser?.uid ?? null});
  return result.data;
}

export async function completePatientOnboarding(data = {}) {
  const result = await completePatientOnboardingCallable({...data, sessionUid: auth.currentUser?.uid ?? null});
  return result.data;
}

export async function submitPsychologistApplication(data = {}) {
  const result = await submitPsychologistApplicationCallable({...data, sessionUid: auth.currentUser?.uid ?? null});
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
