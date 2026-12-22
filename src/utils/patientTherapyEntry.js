import { isActiveTherapy } from "./therapyContext.js";
import { safeReturnPath } from "./returnPath.js";

export const ACTIVE_THERAPY_LIMIT_MESSAGE =
  "Ya tienes 3 terapias activas. No puedes iniciar otra por ahora.";

export const activeTherapyListRoute = {
  name: "dashboard",
  query: { view: "terapias-activas" },
};

export function isActiveTherapyLimitError(error) {
  return error?.code === "functions/failed-precondition" &&
    error.details?.reason === "active-therapy-limit";
}

export function surveyTherapyNotice(therapies) {
  const active = therapies.filter(isActiveTherapy);
  if (!active.length) return null;
  if (active.length === 1) {
    return {
      message: "Ya tienes una terapia activa.",
      label: "Ver mi terapia",
      to: { name: "terapiadetail", query: { id: active[0].id, contextMode: "patient" } },
    };
  }
  return {
    message: `Tienes ${active.length} terapias activas.`,
    label: "Ver mis terapias",
    to: activeTherapyListRoute,
  };
}

// A failed or cached lookup is not evidence that an active therapy is absent.
export async function resolveSignedInDestination({
  defaultRoute, requestedRoute, isPatient, readTherapies,
}) {
  if (defaultRoute !== "/dashboard") return defaultRoute;
  const explicitRoute = safeReturnPath(requestedRoute, "");
  if (explicitRoute) return explicitRoute;
  if (!isPatient) return defaultRoute;
  try {
    const therapies = await readTherapies();
    return therapies.some(isActiveTherapy) ? defaultRoute : "/encuesta";
  } catch {
    return defaultRoute;
  }
}

// A legacy callable may silently attach a reservation to an existing therapy.
export async function canUseNewTherapyQuote({ quote, readTherapies }) {
  if (quote?.startNewTherapySupported === true) return true;
  try {
    const therapies = await readTherapies();
    return !therapies.some(isActiveTherapy);
  } catch {
    return false;
  }
}
