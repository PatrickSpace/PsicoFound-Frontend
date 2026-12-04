<template>
  <div class="brand-system-scope onboarding-resolver min-dvh-page">
    <v-card v-if="reviewTarget" class="pa-6 card-backgoundcustom onboarding-recovery">
      <h1 class="text-h5 font-weight-bold">Continúa con tu cuenta de Lurems</h1>
      <p class="my-4">Si abriste un correo de revisión profesional, continúa con la cuenta que usaste para enviar la solicitud.</p>
      <p class="mb-4"><strong>{{ authStore.currentUser?.email }}</strong></p>
      <v-btn class="pf-btn-primary" :to="reviewTarget">Continuar con esta cuenta</v-btn>
    </v-card>
    <v-card v-else-if="needsConsent" class="pa-6 card-backgoundcustom onboarding-recovery">
      <h1 class="text-h5 font-weight-bold">Completa tu registro</h1>
      <p class="my-4">Tu acceso ya existe. Revisa los documentos para terminar de preparar tu perfil sin crear otra cuenta.</p>
      <v-alert v-if="errorMessage" type="error" variant="tonal" class="mb-4">{{ errorMessage }}</v-alert>
      <v-switch
        v-if="!savedIntent"
        v-model="selectedIntent"
        :true-value="REGISTRATION_INTENTS.PSYCHOLOGIST"
        :false-value="REGISTRATION_INTENTS.PATIENT"
        label="Quiero registrarme como profesional"
        :disabled="loading"
        color="primary"
      />
      <template v-if="hasPublishedLegalDocuments">
        <p class="text-body-2">Versión {{ legalConfig.version }}</p>
        <div class="d-flex flex-wrap ga-2 my-3">
          <v-btn :href="legalConfig.termsUrl" target="_blank" rel="noopener noreferrer" variant="text">Términos de uso</v-btn>
          <v-btn :href="legalConfig.privacyUrl" target="_blank" rel="noopener noreferrer" variant="text">Política de privacidad</v-btn>
        </div>
        <v-checkbox v-model="accepted" label="He leído y acepto los términos de uso y la política de privacidad vigentes." :disabled="loading" />
      </template>
      <v-alert v-else type="info" variant="tonal" class="my-4">{{ legalConfig.loading ? 'Consultando documentos legales…' : legalConfig.error || 'Los documentos legales todavía no están disponibles.' }}</v-alert>
      <v-btn class="pf-btn-primary" :disabled="!accepted || !hasPublishedLegalDocuments || loading" :loading="loading" @click="resolveOnboarding">Completar registro</v-btn>
    </v-card>
    <template v-else-if="!errorMessage">
      <v-progress-circular color="primary" indeterminate size="44" />
      <p class="text-body-2 text-medium-emphasis">Preparando tu cuenta…</p>
    </template>
    <template v-else>
      <v-icon color="error" size="44">mdi-alert-circle-outline</v-icon>
      <p class="text-body-2 text-center">{{ errorMessage }}</p>
      <v-btn class="pf-btn-primary" @click="resolveOnboarding">Intentar nuevamente</v-btn>
    </template>
    <UseAnotherAccount />
  </div>
</template>
<script setup>
import { onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import UseAnotherAccount from "@/components/auth/UseAnotherAccount.vue";
import { useAccountSession } from "@/composables/useAccountSession";
import { useAuthStore } from "@/store/auth";
import { safeReturnPath } from "@/utils/returnPath";
import { auth } from "@/plugins/Firebase/firebase";
import { getUserById } from "@/services/userService";
import { hasPublishedLegalDocuments, legalConfig } from "@/config/legal";
import { finalizeRegistration, getPostAuthenticationRoute, readRegistrationIntent, rememberRegistrationIntent, REGISTRATION_INTENTS } from "@/services/onboardingService";
const router = useRouter();
const route = useRoute();
const errorMessage = ref(""), needsConsent = ref(false), accepted = ref(false), loading = ref(false);
const authStore = useAuthStore();
const captureSession = useAccountSession();
const savedIntent = ref("");
const selectedIntent = ref(REGISTRATION_INTENTS.PATIENT);
const reviewTarget = ref("");
watch(() => legalConfig.version, () => { accepted.value = false; });
onMounted(resolveOnboarding);
async function resolveOnboarding() {
  if (loading.value) return;
  const user = auth.currentUser;
  const uid = user?.uid;
  const active = captureSession(user);
  errorMessage.value = "";
  if (!uid) { await router.replace("/login"); return; }
  loading.value = true;
  try {
    let profile = await getUserById(uid);
    if (!active()) return;
    if (!profile) {
      if (route.path !== "/registro") {
        const target = route.query.revision === "profesional" ? route.fullPath : route.query.redirect;
        await router.replace({path: "/registro", query: {redirect: safeReturnPath(target)}});
        return;
      }
      needsConsent.value = true;
      savedIntent.value = readRegistrationIntent(uid);
      if (!accepted.value || !hasPublishedLegalDocuments.value) return;
      const intent = savedIntent.value || selectedIntent.value;
      rememberRegistrationIntent(uid, intent);
      const result = await finalizeRegistration({intent, displayName: user.displayName || "",
        legalAccepted: true, legalVersion: legalConfig.version, termsUrl: legalConfig.termsUrl, privacyUrl: legalConfig.privacyUrl});
      if (!active()) return;
      profile = result.profile;
      rememberRegistrationIntent(uid);
    }
    const next = getPostAuthenticationRoute(profile);
    if (route.query.revision === "profesional") {
      reviewTarget.value = next;
      return;
    }
    const redirect = safeReturnPath(route.query.redirect);
    await router.replace(typeof route.query.redirect === "string" ?
      (next === "/dashboard" ? redirect :
        {path: next, query: {redirect}}) : next);
  } catch (error) {
    if (!active()) return;
    console.error("Onboarding resolution error:", error);
    errorMessage.value = "No pudimos preparar tu cuenta. Revisa tu conexión e inténtalo nuevamente.";
  } finally { if (active()) loading.value = false; }
}
</script>
<style scoped>
.onboarding-resolver { display:grid; place-content:center; justify-items:center; gap:16px; padding:24px; background:var(--pf-auth-gradient); }
.onboarding-recovery { width:min(100%, 620px); }
</style>
