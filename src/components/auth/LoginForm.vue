<template>
  <div>
    <v-form v-model="valid" @submit.prevent="LogIn()">
      <v-container class="px-0">
        <v-text-field
        class="bg-transparent"
          v-model="form.usuario"
          label="Correo"
          placeholder="Correo electronico"
          :rules="[r.required, r.email]"
          required
          clearable
        />
        <v-text-field
        class="bg-transparent"
          v-model="form.password"
          label="Contraseña"
          type="password"
          :rules="[r.required, r.min]"
          required
          clearable
        />
        <v-btn
          block
          class="my-5 pf-btn-primary"
          elevation="4"
          size="large"
          type="submit"
          :disabled="!valid || signingIn"
          :loading="loading"
        >
          Iniciar Sesión
          <template #append>
            <v-icon>mdi-arrow-right</v-icon>
          </template>
        </v-btn>
      </v-container>
    </v-form>
    <v-divider></v-divider>
    <v-btn
      block
      class="mt-3 pf-btn-ghost"
      variant="text"
      :disabled="signingIn"
      @click="openPasswordReset"
    >
      ¿Olvidaste tu contraseña?
    </v-btn>
    <v-btn
      block
      class="mt-5 text-left pf-btn-primary auth-provider-button"
      id="google-login-button"
      elevation="4"
      size="large"
      type="button"
      @click="loginWithProvider('google')"
      :disabled="signingIn"
      :loading="activeProvider === 'google'"
    >
      Iniciar sesión con Google
      <template #prepend>
        <v-icon size="24">mdi-google</v-icon>
      </template>
    </v-btn>
    <v-btn
      block
      class="mt-3 mb-5 text-left pf-btn-primary auth-provider-button"
      id="microsoft-login-button"
      elevation="4"
      size="large"
      type="button"
      :disabled="signingIn"
      :loading="activeProvider === 'microsoft'"
      @click="loginWithProvider('microsoft')"
    >
      Iniciar sesión con Microsoft
      <template #prepend>
        <svg class="microsoft-mark" aria-hidden="true" focusable="false" width="24" height="24" viewBox="-3 -3 26 26">
          <path fill="#f25022" d="M0 0h9v9H0z" />
          <path fill="#7fba00" d="M11 0h9v9h-9z" />
          <path fill="#00a4ef" d="M0 11h9v9H0z" />
          <path fill="#ffb900" d="M11 11h9v9h-9z" />
        </svg>
      </template>
    </v-btn>
    <v-alert v-if="message" class="mt-4" :color="messageColor" variant="tonal">
      {{ message }}
    </v-alert>
    <v-dialog v-model="resetDialog" max-width="480">
      <v-card class="pa-4 card-backgoundcustom">
        <v-card-title class="text-h6 font-weight-bold">
          Recuperar contraseña
        </v-card-title>
        <v-card-text>
          <p class="text-body-2 mb-4">
            Te enviaremos un enlace si el correo corresponde a una cuenta.
          </p>
          <v-text-field
            v-model="resetEmail"
            label="Correo"
            type="email"
            autocomplete="email"
            :rules="[r.required, r.email]"
          />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn class="pf-btn-ghost" @click="resetDialog = false">
            Cancelar
          </v-btn>
          <v-btn
            class="pf-btn-primary"
            :loading="resettingPassword"
            :disabled="r.email(resetEmail) !== true"
            @click="resetPassword"
          >
            Enviar enlace
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>
<style scoped>
.microsoft-mark {
  background: #fff;
  border-radius: 4px;
}

@media (max-width: 360px) {
  .auth-provider-button {
    padding-inline: 12px !important;
    font-size: 0.875rem;
    grid-template-columns: max-content minmax(0, auto) max-content;
  }

  .auth-provider-button :deep(.v-btn__content) {
    white-space: normal;
  }
}
</style>
<script setup>
import { computed, reactive, ref } from "vue";
import { auth } from "@/plugins/Firebase/firebase";
import {
  signInWithEmailAndPassword,
  GoogleAuthProvider,
  OAuthProvider,
  sendPasswordResetEmail,
  signInWithPopup,
} from "firebase/auth";
import { useRouter } from "vue-router";
import { loginErrorMessage } from "@/utils/loginErrorMessage";
import { safeReturnPath } from "@/utils/returnPath";
import { useAppContextStore } from "@/store/appContext";
import { getUserById } from "@/services/userService";
import { getTherapiesByPatient } from "@/services/terapiaService";
import { resolveSignedInDestination } from "@/utils/patientTherapyEntry";
import {
  getPostAuthenticationRoute,
} from "@/services/onboardingService";

const router = useRouter();
const appContext = useAppContextStore();

const form = reactive({ usuario: "", password: "" });
const valid = ref(false);
const loading = ref(false);
const activeProvider = ref(null);
const signingIn = computed(() => loading.value || activeProvider.value !== null);
const resetDialog = ref(false);
const resetEmail = ref("");
const resettingPassword = ref(false);
const message = ref("");
const messageColor = ref("info");

const r = {
  required: (v) => !!v || "Requerido",
  email: (v) => /.+@.+\..+/.test(v) || "Email inválido",
  min: (v) => v?.length >= 6 || "Mínimo 6 caracteres",
};

async function LogIn() {
  if (!valid.value || signingIn.value) return;
  message.value = "";
  loading.value = true;
  try {
    const userlogged = await signInWithEmailAndPassword(
      auth,
      form.usuario,
      form.password
    );
    await routeAfterLogin(userlogged.user);
  } catch (e) {
    console.error("Login error:", e);
    messageColor.value = "error";
    message.value = loginErrorMessage(e);
  } finally {
    loading.value = false;
  }
}

async function loginWithProvider(providerName) {
  if (signingIn.value) return;
  message.value = "";
  activeProvider.value = providerName;

  try {
    const provider =
      providerName === "microsoft"
        ? new OAuthProvider("microsoft.com")
        : new GoogleAuthProvider();
    const { user } = await signInWithPopup(auth, provider);
    await routeAfterLogin(user);
  } catch (error) {
    // Do not log OAuth errors: they can carry credentials or personal data.
    messageColor.value = "error";
    message.value = loginErrorMessage(error, providerName);
  } finally {
    activeProvider.value = null;
  }
}

async function routeAfterLogin(user) {
  const usesPassword = user.providerData.some(
    (provider) => provider.providerId === "password"
  );
  if (usesPassword && !user.emailVerified) {
    await router.replace({
      path: "/verificar-correo",
      query: {
        redirect:
          typeof router.currentRoute.value.query.redirect === "string"
            ? router.currentRoute.value.query.redirect
            : "/onboarding",
      },
    });
    return;
  }
  let profile = await getUserById(user.uid);

  if (!profile) {
    const redirect = router.currentRoute.value.query.redirect;
    await router.replace(typeof redirect === "string" ?
      {path: "/onboarding", query: {redirect: safeReturnPath(redirect)}} : "/onboarding");
    return;
  }

  await appContext.loadForUser(user.uid, { force: true });
  const onboardingRoute = getPostAuthenticationRoute(profile);
  const requestedRoute = router.currentRoute.value.query.redirect;
  const target = await resolveSignedInDestination({
    defaultRoute: onboardingRoute,
    requestedRoute,
    isPatient: profile.accountStatus !== "suspended" &&
      !appContext.isAdmin && appContext.hasPatientAccess && appContext.activeMode === "patient",
    readTherapies: () => getTherapiesByPatient(user.uid, { fromServer: true }),
  });
  if (auth.currentUser?.uid !== user.uid) return;

  if (
    target.startsWith("/psicologo/") &&
    appContext.hasPsychologistAccess
  ) {
    appContext.setActiveMode("psychologist");
  }

  await router.replace(target);
}

function openPasswordReset() {
  resetEmail.value = form.usuario.trim();
  resetDialog.value = true;
}

async function resetPassword() {
  if (r.email(resetEmail.value) !== true || resettingPassword.value) return;
  resettingPassword.value = true;
  try {
    await sendPasswordResetEmail(auth, resetEmail.value.trim());
    resetDialog.value = false;
    messageColor.value = "success";
    message.value =
      "Si el correo corresponde a una cuenta, recibirás un enlace para restablecer la contraseña.";
  } catch (error) {
    console.error("Password reset error:", error);
    resetDialog.value = false;
    messageColor.value = "success";
    message.value =
      "Si el correo corresponde a una cuenta, recibirás un enlace para restablecer la contraseña.";
  } finally {
    resettingPassword.value = false;
  }
}
</script>
