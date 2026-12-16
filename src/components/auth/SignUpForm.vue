<template>
  <div class="signup-flow">
    <v-switch
      v-model="registrationIntent"
      :true-value="REGISTRATION_INTENTS.PSYCHOLOGIST"
      :false-value="REGISTRATION_INTENTS.PATIENT"
      :label="
        registrationIntent === REGISTRATION_INTENTS.PSYCHOLOGIST
          ? 'Registro como psicólogo/a'
          : 'Registro como paciente'
      "
      color="primary"
      hide-details
      :disabled="loadingEmail || loadingGoogle"
    />

    <v-alert
      v-if="errorMessage"
      class="mt-5"
      color="error"
      icon="mdi-alert-circle-outline"
      variant="tonal"
      closable
      @click:close="errorMessage = ''"
    >
      {{ errorMessage }}
    </v-alert>

    <v-checkbox
      v-model="termsAccepted"
      class="signup-terms mt-3"
      color="primary"
      density="compact"
      :disabled="loadingEmail || loadingGoogle"
      hide-details
    >
      <template #label>
        <span class="text-caption">
          Acepto los
          <a
            v-if="hasPublishedLegalDocuments"
            :href="legalConfig.termsUrl"
            target="_blank"
            rel="noopener noreferrer"
            @click.stop
          >términos de uso</a>
          <router-link v-else to="/terminos" target="_blank" @click.stop>
            términos de uso
          </router-link>
          y la
          <a
            v-if="hasPublishedLegalDocuments"
            :href="legalConfig.privacyUrl"
            target="_blank"
            rel="noopener noreferrer"
            @click.stop
          >política de privacidad</a><span v-else>política de privacidad</span>.
        </span>
      </template>
    </v-checkbox>

    <v-alert
      v-if="!hasPublishedLegalDocuments"
      class="mt-3"
      color="warning"
      variant="tonal"
      icon="mdi-file-alert-outline"
    >
      {{ legalConfig.loading ? "Consultando documentos legales…" : legalConfig.error || "El registro está temporalmente deshabilitado hasta publicar los términos de uso y la política de privacidad." }}
    </v-alert>

    <v-btn
      block
      class="my-5 pf-btn-google"
      size="large"
      :loading="loadingGoogle"
      :disabled="loadingEmail"
      @click="registerWithGoogle"
    >
      Continuar con Google
      <template #prepend>
        <v-icon>mdi-google</v-icon>
      </template>
    </v-btn>

    <div class="signup-divider" aria-hidden="true">
      <v-divider />
      <span>o continúa con correo</span>
      <v-divider />
    </div>

    <v-form v-model="valid" @submit.prevent="registerWithEmail">
      <v-container class="px-0 pb-0">
        <v-text-field
          v-model="form.email"
          class="mb-2"
          label="Correo"
          placeholder="tu@email.com"
          autocomplete="email"
          :rules="[rules.required, rules.email]"
          required
          clearable
        />
        <v-text-field
          v-model="form.password"
          label="Contraseña"
          type="password"
          autocomplete="new-password"
          :rules="[rules.required, rules.min]"
          required
          clearable
        />
        <v-btn
          block
          class="mt-5 pf-btn-primary"
          size="large"
          type="submit"
          :disabled="!canSubmitEmail"
          :loading="loadingEmail"
        >
          Crear cuenta
          <template #append>
            <v-icon>mdi-arrow-right</v-icon>
          </template>
        </v-btn>
      </v-container>
    </v-form>
  </div>
</template>

<script setup>
import { computed, reactive, ref, watch } from "vue";
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
} from "firebase/auth";
import { useRouter } from "vue-router";
import { registrationReferral, clearRegistrationReferral } from "@/services/referralRegistration";
import { sendVerificationEmail } from "@/services/emailVerificationService";
import { auth } from "@/plugins/Firebase/firebase";
import { useAppContextStore } from "@/store/appContext";
import {
  finalizeRegistration,
  getCallableErrorMessage,
  REGISTRATION_INTENT_STORAGE_KEY,
  REGISTRATION_INTENTS,
} from "@/services/onboardingService";
import {
  hasPublishedLegalDocuments,
  legalConfig,
} from "@/config/legal";

const emit = defineEmits(["registration-pending", "registration-error"]);
const router = useRouter();
const appContext = useAppContextStore();
const registrationIntent = ref(REGISTRATION_INTENTS.PATIENT);
const form = reactive({ email: "", password: "" });
const valid = ref(false);
const termsAccepted = ref(false);
watch(() => legalConfig.version, () => { termsAccepted.value = false; });
const loadingEmail = ref(false);
const loadingGoogle = ref(false);
const errorMessage = ref("");

const rules = {
  required: (value) => Boolean(value) || "Requerido",
  email: (value) => /.+@.+\..+/.test(value) || "Correo electrónico inválido",
  min: (value) => value?.length >= 6 || "Mínimo 6 caracteres",
};

const canSubmitEmail = computed(
  () =>
    valid.value &&
    termsAccepted.value &&
    hasPublishedLegalDocuments.value &&
    !loadingEmail.value &&
    !loadingGoogle.value
);

async function registerWithEmail() {
  if (!canSubmitEmail.value) return;

  const registration = captureRegistration();
  rememberRegistrationIntent();
  loadingEmail.value = true;
  errorMessage.value = "";
  emit("registration-pending", true);

  try {
    if (auth.currentUser) {
      await finishRegistration(auth.currentUser, registration);
    } else {
      const credential = await createUserWithEmailAndPassword(
        auth,
        form.email,
        form.password
      );
      await finishRegistration(credential.user, registration);
    }
  } catch (error) {
    console.error("Email registration error:", error);
    errorMessage.value = getRegistrationErrorMessage(error);
    emit("registration-error", errorMessage.value);
  } finally {
    loadingEmail.value = false;
    emit("registration-pending", false);
  }
}

async function registerWithGoogle() {
  if (loadingGoogle.value || loadingEmail.value) return;

  if (!termsAccepted.value) {
    errorMessage.value =
      "Acepta los términos de uso y la política de privacidad para continuar.";
    return;
  }
  if (!hasPublishedLegalDocuments.value) {
    errorMessage.value =
      "El registro no está disponible hasta publicar los documentos legales.";
    return;
  }

  const registration = captureRegistration();
  rememberRegistrationIntent();
  loadingGoogle.value = true;
  errorMessage.value = "";
  emit("registration-pending", true);

  try {
    const result = await signInWithPopup(auth, new GoogleAuthProvider());
    await finishRegistration(result.user, registration);
  } catch (error) {
    console.error("Google registration error:", error);
    errorMessage.value = getRegistrationErrorMessage(error);
    emit("registration-error", errorMessage.value);
  } finally {
    loadingGoogle.value = false;
    emit("registration-pending", false);
  }
}

function captureRegistration() {
  const intent = registrationIntent.value;
  const referral = intent === REGISTRATION_INTENTS.PATIENT ? registrationReferral() : "";
  return {
    intent,
    legalAccepted: true,
    legalVersion: legalConfig.version,
    termsUrl: legalConfig.termsUrl,
    privacyUrl: legalConfig.privacyUrl,
    ...(referral ? { referral } : {}),
  };
}

async function finishRegistration(user, registration) {
  const result = await finalizeRegistration({
    ...registration,
    displayName: user.displayName || "",
  });
  sessionStorage.removeItem(REGISTRATION_INTENT_STORAGE_KEY);
  clearRegistrationReferral();
  const usesPassword = user.providerData.some(
    (provider) => provider.providerId === "password"
  );
  if (usesPassword && !user.emailVerified) {
    let delivery = "sent";
    try { await sendVerificationEmail(user); }
    catch { delivery = "failed"; }
    await router.replace({
      path: "/verificar-correo",
      query: { redirect: result.nextRoute, delivery },
    });
    return;
  }
  await appContext.loadForUser(user.uid, { force: true });
  await router.replace(result.nextRoute);
}

function rememberRegistrationIntent() {
  sessionStorage.setItem(
    REGISTRATION_INTENT_STORAGE_KEY,
    registrationIntent.value
  );
}

function getRegistrationErrorMessage(error) {
  const code = error?.code || "";

  if (code.includes("email-already-in-use")) {
    return "Este correo ya tiene una cuenta. Inicia sesión para continuar.";
  }

  if (code.includes("popup-closed-by-user")) {
    return "Se cerró la ventana de Google antes de completar el registro.";
  }

  if (code.includes("internal")) {
    return "No pudimos terminar de preparar tu perfil. Intenta nuevamente o inicia sesión para retomar el registro.";
  }

  return getCallableErrorMessage(
    error,
    "No pudimos crear tu cuenta. Intenta nuevamente."
  );
}
</script>

<style scoped>
.signup-flow {
  width: 100%;
}

.signup-divider {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  color: rgb(var(--v-theme-text-secondary));
  font-size: 0.75rem;
}

.signup-terms :deep(.v-label) {
  opacity: 1;
}
</style>
