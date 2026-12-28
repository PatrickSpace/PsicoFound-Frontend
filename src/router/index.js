import { complaintBook35QA } from "@/services/complaintBook35Service";
import { callPatientIdentity36, identityRoute, patientIdentity36QA } from "@/services/patientIdentity36Service";
import { callPatientTerms35, patientTerms35QA, termsRoute } from "@/services/patientTerms35Service";
import { caseCenter34QA } from "@/services/caseCenter34Service";
import { professionalSettlement33QA } from "@/services/professionalSettlement33Service";
import { therapyDiaryPrivacyQA } from "@/services/therapyDiaryPrivacyService";
import { createRouter, createWebHistory } from "vue-router";
import { useAuthStore } from "@/store/auth";
import { safeReturnPath } from "@/utils/returnPath";
import { installChunkRecovery } from "@/utils/chunkRecovery";
import { installNavigationFeedback } from "@/composables/useNavigationFeedback";
const InicioencuestaView = () => import("@/views/encuesta/InicioEncuestaView.vue");
const EncuestaView = () => import("@/views/encuesta/EncuestaView.vue");
const PacientesView = () => import("@/views/PacientesView.vue");
const HomeView = () => import("@/views/Auth/HomeView.vue");
const DasboardView = () => import("@/views/mainviews/DashboardView.vue");
const LogInView = () => import("@/views/Auth/LogIn.vue");
const SignUpview = () => import("@/views/Auth/SingUp.vue");
const VerifyEmailView = () => import("@/views/Auth/VerifyEmailView.vue");
const ElegirTerapeutaView = () => import("@/views/encuesta/ElegirTerapeuta.vue");
const SesionesView = () => import("@/views/mainviews/MisSesionesView.vue");
const ProgresoView = () => import("@/views/mainviews/ProgresoView.vue");
const RegistroEmocionalView = () => import("@/views/mainviews/RegistroEmocionalView.vue");
const HistorialView = () => import("@/views/mainviews/HistorialView.vue");
const HerramientasView = () => import("@/views/mainviews/HerramientasView.vue");
const ConfiguracionView = () => import("@/views/mainviews/ConfiguracionView.vue");
const TerapiaDetailView = () => import("@/views/terapias/TerapiaDetailView.vue");
const PsicologoSesionesView = () => import("@/views/psicologo/PsicologoSesionesView.vue");
const OnboardingEntryView = () => import("@/views/onboarding/OnboardingEntryView.vue");
const PatientOnboardingView = () => import("@/views/onboarding/PatientOnboardingView.vue");
const PsychologistOnboardingView = () => import("@/views/onboarding/PsychologistOnboardingView.vue");
const PsychologistPendingView = () => import("@/views/onboarding/PsychologistPendingView.vue");
import { useAppContextStore } from "@/store/appContext";
import { shouldRouteToAdmin, ADMIN_MOVED_PATH } from "@/utils/adminPortal";

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    ...(complaintBook35QA ? [{
      path: "/libro-de-reclamaciones-qa", name: "complaint-book-35-qa",
      component: () => import("@/views/legal/ComplaintBook35View.vue"),
      meta: { public: true },
    }] : []),
    ...(patientTerms35QA ? [{
      path: "/onboarding/terminos-prueba", name: "patient-terms-35-qa",
      component: () => import("@/views/onboarding/PatientTerms35View.vue"),
      meta: { modes: ["patient"] },
    }] : []),
    ...(patientIdentity36QA ? [{
      path: "/onboarding/identidad", name: "patient-identity-qa",
      component: () => import("@/views/onboarding/PatientIdentity36View.vue"),
      meta: { modes: ["patient"] },
    }] : []),
    ...(caseCenter34QA ? [{
      path: "/centro-de-casos", name: "case-center-34-qa",
      component: () => import("@/views/mainviews/CaseCenter34View.vue"),
      meta: { modes: ["patient", "psychologist"] },
    }] : []),
    ...(therapyDiaryPrivacyQA ? [{
      path: "/cuenta-y-privacidad-qa", name: "privacy-17-qa",
      component: () => import("@/views/mainviews/Privacy17LifecycleView.vue"),
    }] : []),
    ...(professionalSettlement33QA ? [{
      path: "/psicologo/ingresos", name: "psicologo-ingresos-qa",
      component: () => import("@/views/psicologo/ProfessionalSettlement33View.vue"),
      meta: { modes: ["psychologist"] },
    }] : []),
    { path: ADMIN_MOVED_PATH, name: "admin-moved", component: () => import("@/views/Auth/AdminMovedView.vue"), meta: { public: true } },
    { path: "/admin/:pathMatch(.*)*", redirect: ADMIN_MOVED_PATH },
    { path: "/psicologos", redirect: ADMIN_MOVED_PATH },
    {
      path: "/cuenta-suspendida", name: "suspended-account",
      component: () => import("@/views/Auth/SuspendedAccountView.vue"),
    },
    {
      path: "/privacidad",
      name: "privacy",
      component: () => import("@/views/legal/PublicLegalView.vue"),
      meta: { public: true, legalDocument: true, legalKind: "privacy" },
    },

    {
      path: "/terminos",
      name: "terms",
      component: () => import("@/views/legal/PublicLegalView.vue"),
      meta: { public: true, legalDocument: true, legalKind: "terms" },
    },
    {
      path: "/",
      name: "home",
      component: HomeView,
      meta: { public: true },
    },
    {
      path: "/registro",
      name: "registro",
      component: SignUpview,
      meta: { public: true, guestOnly: true },
    },
    {
      path: "/iniciarencuesta",
      name: "Inicioencuesta",
      component: InicioencuestaView,
    },
    {
      path: "/encuesta",
      name: "encuesta",
      component: EncuestaView,
    },
    {
      path: "/pacientes",
      name: "pacientes",
      component: PacientesView,
      meta: { modes: ["psychologist"] },
    },
    {
      path: "/dashboard",
      name: "dashboard",
      component: DasboardView,
      meta: { modes: ["patient"] },
    },
    {
      path: "/login",
      name: "login",
      component: LogInView,
      meta: { public: true, guestOnly: true },
    },
    {
      path: "/verificar-correo",
      name: "verify-email",
      component: VerifyEmailView,
      meta: { emailVerification: true },
    },
    {
      path: "/onboarding",
      name: "onboarding",
      component: OnboardingEntryView,
      meta: { onboarding: true },
    },
    {
      path: "/onboarding/paciente",
      name: "patient-onboarding",
      component: PatientOnboardingView,
      meta: { onboarding: true },
    },
    {
      path: "/onboarding/psicologo",
      name: "psychologist-onboarding",
      component: PsychologistOnboardingView,
      meta: { onboarding: true },
    },
    {
      path: "/onboarding/psicologo/pendiente",
      name: "psychologist-onboarding-pending",
      component: PsychologistPendingView,
      meta: { onboarding: true },
    },
    {
      path: "/elegirterapeuta",
      name: "elegirterapeuta",
      component: ElegirTerapeutaView,
      meta: { modes: ["patient"] },
    },
    {
      path: "/sesiones",
      name: "sesiones",
      component: SesionesView,
      meta: { modes: ["patient"] },
    },
    {
      path: "/progreso",
      name: "progreso",
      component: ProgresoView,
      meta: { modes: ["patient", "psychologist"] },
    },
    {
      path: "/registro-emocional",
      name: "registro-emocional",
      component: RegistroEmocionalView,
      meta: { modes: ["patient", "psychologist"] },
    },
    {
      path: "/historial",
      name: "historial",
      component: HistorialView,
      meta: { modes: ["patient", "psychologist"] },
    },
    {
      path: "/herramientas",
      name: "herramientas",
      component: HerramientasView,
      meta: { modes: ["patient", "psychologist"] },
    },
    {
      path: "/configuracion",
      name: "configuracion",
      component: ConfiguracionView,
      meta: { modes: ["patient", "psychologist"] },
    },
    {
      path: "/terapiadetail",
      name: "terapiadetail",
      component: TerapiaDetailView,
      meta: { modes: ["patient", "psychologist"] },
    },
    {
      path: "/psicologo/sesiones",
      name: "psicologo-sesiones",
      component: PsicologoSesionesView,
      meta: { modes: ["psychologist"] },
    },
 
]});

installNavigationFeedback(router, {
  onError: () => window.dispatchEvent(new CustomEvent("api-error", {
    detail: { message: "No pudimos abrir esta pantalla. Revisa tu conexión e inténtalo de nuevo." },
  })),
});

router.beforeEach(async (to) => {
  // Legal documents must remain readable before login or email verification.
  if (to.meta.legalDocument || to.name === "complaint-book-35-qa") return;
  // The landing page needs neither identity nor protected resources.
  if (to.name === "home" || to.name === "admin-moved") return;
  const authStore = useAuthStore();
  await authStore.initAuth();
  const user = authStore.currentUser;
  const isPublicRoute = Boolean(to.meta.public);
  const isGuestOnlyRoute = Boolean(to.meta.guestOnly);

  if (!user && !isPublicRoute) {
    return {
      path: "/login",
      query: { redirect: to.fullPath },
    };
  }

  if (user) {
    const context = useAppContextStore();
    await context.loadForUser(user.uid);
    const profile = context.userProfile;
    if (profile?.accountStatus === "suspended") {
      if (to.name === "suspended-account") return;
      return "/cuenta-suspendida";
    }
    if (shouldRouteToAdmin(profile) && !to.meta.emailVerification) return ADMIN_MOVED_PATH;
    if (to.name === "suspended-account") return "/configuracion";
  }

  const usesPassword = user?.providerData?.some(
    (provider) => provider.providerId === "password"
  );
  if (
    user &&
    usesPassword &&
    !user.emailVerified &&
    !to.meta.emailVerification
  ) {
    return {
      path: "/verificar-correo",
      query: { redirect: to.fullPath },
    };
  }

  if (user && isGuestOnlyRoute) {
    if (to.name === "registro") return;
    return typeof to.query.redirect === "string" ?
      {path: "/onboarding", query: {redirect: safeReturnPath(to.query.redirect)}} : "/onboarding";
  }

  // The verification view refreshes the token even when the Auth user already reports a verified email.
  if (to.meta.emailVerification) return;

  if (user && !isPublicRoute) {
    const appContext = useAppContextStore();
    await appContext.loadForUser(user.uid);
    const [{ getAccountAccessStatus }, { getBlockingOnboardingRoute, getPostAuthenticationRoute }] = await Promise.all([
      import("@/services/accountService"), import("@/services/onboardingService"),
    ]);
    if (appContext.userProfile) {
      const access = await getAccountAccessStatus();
      if (access.privacy17Status === "deletion_requested" &&
          (access.privacy17WholeAccount || appContext.activeMode === "patient")) {
        if (to.name === "privacy-17-qa") return;
        return { name: "privacy-17-qa" };
      }
      if (access.reason === "consent_required") {
        return {path: "/registro", query: {redirect: safeReturnPath(to.fullPath)}};
      }
    }
    const blockingOnboardingRoute = getBlockingOnboardingRoute(
      appContext.userProfile || {}
    );

    if (
      blockingOnboardingRoute &&
      !to.meta.onboarding &&
      to.path !== blockingOnboardingRoute
    ) {
      return {path: blockingOnboardingRoute, query: {redirect: safeReturnPath(to.fullPath)}};
    }

    // Independent-profile accounts explicitly have no patient permissions
    // before completing the patient enrollment. Do not infer them from the
    // default active mode or from a direct URL.
    const profile = appContext.userProfile;
    if (profile?.independentProfiles === true && !appContext.hasPatientAccess) {
      const isActivation = to.name === "patient-onboarding" &&
        (profile.registrationIntent === "patient" ||
          (to.query.activation === "patient" && appContext.canActivatePatientProfile));
      const patientOnly = ["Inicioencuesta", "encuesta", "elegirterapeuta"].includes(to.name) ||
        (Array.isArray(to.meta.modes) && to.meta.modes.length === 1 && to.meta.modes[0] === "patient");
      if (!isActivation && (to.name === "patient-onboarding" || patientOnly ||
          (!to.meta.onboarding && !appContext.hasPsychologistAccess && !appContext.isAdmin))) {
        const target = getPostAuthenticationRoute(profile);
        return target === to.path ? undefined : target;
      }
    }

    if (patientIdentity36QA &&
        ["Inicioencuesta", "encuesta", "elegirterapeuta"].includes(to.name)) {
      if (appContext.activeMode !== "patient") return defaultRouteForMode(appContext.activeMode);
      try {
        const identity = await callPatientIdentity36("status");
        if (identity.canContinue !== true) return identityRoute(to.fullPath);
      } catch (error) {
        if (error.details?.reason !== "identity36_disabled") return identityRoute(to.fullPath);
      }
    }

    if (patientTerms35QA &&
        !(to.name === "elegirterapeuta" && to.query.crisis === "1") &&
        ["Inicioencuesta", "encuesta", "elegirterapeuta"].includes(to.name)) {
      if (appContext.activeMode !== "patient") return defaultRouteForMode(appContext.activeMode);
      try {
        if (!(await callPatientTerms35("check")).accepted) return termsRoute(to.fullPath);
      } catch (error) {
        if (error.details?.reason !== "patient_terms_35_disabled") return termsRoute(to.fullPath);
      }
    }

    if (to.name === "herramientas" && appContext.activeMode === "patient") {
      return { name: "dashboard" };
    }

    const allowedModes = Array.isArray(to.meta.modes) ? to.meta.modes : [];

    if (
      allowedModes.length > 0 &&
      !allowedModes.includes(appContext.activeMode)
    ) {
      const availableMode = allowedModes.find((mode) =>
        appContext.availableModes.some((item) => item.value === mode)
      );

      if (availableMode) {
        appContext.setActiveMode(availableMode);
        return;
      }

      return defaultRouteForMode(appContext.activeMode);
    }
  }
});

installChunkRecovery(router, window);

export default router;

function defaultRouteForMode(mode) {
  if (mode === "psychologist") {
    return "/psicologo/sesiones";
  }

  if (!mode) return ADMIN_MOVED_PATH;

  return "/dashboard";
}
