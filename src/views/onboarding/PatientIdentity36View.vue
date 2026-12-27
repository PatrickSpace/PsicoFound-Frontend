<template>
  <OnboardingShell eyebrow="Perfil de paciente" title="Verifica tu identidad y edad"
    subtitle="Para iniciar la encuesta o reservar, debes tener 18 años cumplidos y contar con DNI peruano.">
    <v-alert variant="tonal" type="info" class="mb-4">
      Prueba simulada. Usa solo datos ficticios. Esta pantalla no solicita ni guarda imágenes.
    </v-alert>
    <v-progress-linear v-if="busy" indeterminate aria-label="Consultando verificación" />
    <v-alert v-if="error" type="error" variant="tonal" class="my-3" role="alert">{{ error }}</v-alert>

    <template v-if="identity">
      <p class="mt-4 mb-3" role="status">{{ statusText }}</p>
      <v-btn v-if="identity.canContinue" type="button" color="primary" :disabled="busy"
        @click="continueFlow">Continuar</v-btn>
      <template v-else-if="identity.status === 'pending'">
        <template v-if="!identity.reference">
          <p class="mb-3">La prueba simula el cotejo del DNI con una selfie y la comprobación de que la persona está presente. Este permiso biométrico es independiente de los términos de la cuenta.</p>
          <v-checkbox v-model="consent" :disabled="busy" label="Acepto el uso biométrico simulado para verificar mi identidad." />
          <v-btn color="primary" :loading="busy" :disabled="!consent" @click="start">Iniciar simulación</v-btn>
        </template>
        <template v-else-if="identity.awaitingCallback">
          <p class="mb-3">Estamos esperando el resultado de la verificación simulada.</p>
          <v-btn color="primary" :loading="busy" @click="load">Consultar resultado</v-btn>
        </template>
        <v-btn v-else color="primary" :loading="busy" @click="verify">
          {{ error ? "Reintentar verificación" : "Ejecutar verificación simulada" }}
        </v-btn>
      </template>
    </template>
    <v-btn v-if="!identity && error" variant="tonal" :loading="busy" @click="load">Reintentar consulta</v-btn>
    <div class="d-flex flex-wrap ga-2 mt-5">
      <v-btn v-if="['review', 'rejected'].includes(identity?.status)" variant="text" :disabled="busy" @click="load">Actualizar estado</v-btn>
      <v-btn v-if="identity?.reference && identity.status !== 'revoked'" variant="text"
        :disabled="busy" @click="confirmRevoke = true">Retirar consentimiento</v-btn>
      <v-btn to="/configuracion" variant="text">Ir a ayuda y configuración</v-btn>
    </div>
    <p class="text-caption mt-2">Puedes contactar a soporte desde la barra superior de Configuración.</p>
    <v-dialog v-model="confirmRevoke" max-width="440">
      <v-card title="Retirar consentimiento biométrico">
        <v-card-text>La verificación se detendrá. Si tu perfil la requiere, la encuesta y las reservas quedarán bloqueadas. Puedes contactar a soporte.</v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn @click="confirmRevoke = false">Volver</v-btn>
          <v-btn color="primary" @click="revoke">Confirmar retiro</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </OnboardingShell>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import OnboardingShell from "@/components/onboarding/OnboardingShell.vue";
import { useAuthStore } from "@/store/auth";
import { callPatientIdentity36, identityReturnPath } from "@/services/patientIdentity36Service";

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const identity = ref(null);
const consent = ref(false);
const confirmRevoke = ref(false);
const error = ref("");
const busy = ref(false);
let mounted = true;
const statusText = computed(() => {
  if (identity.value.canContinue) {
    return identity.value.required ? "Identidad verificada." : "Tu perfil puede continuar.";
  }
  if (identity.value.status === "rejected" && identity.value.reason === "underage") return "El documento indica que aún no cumples 18 años.";
  return {
    pending: "Verificación pendiente.",
    review: "La verificación del DNI peruano requiere revisión.",
    revoked: "Retiraste el consentimiento biométrico. Contacta a soporte si necesitas ayuda.",
    rejected: "No se pudo verificar el DNI peruano o el cotejo simulado. Contacta a soporte.",
  }[identity.value.status];
});

async function run(task, message) {
  if (busy.value) return;
  const uid = auth.currentUser?.uid;
  const current = () => mounted && auth.currentUser?.uid === uid;
  busy.value = true;
  error.value = "";
  try {
    const result = await task();
    if (current()) identity.value = result;
  } catch {
    if (current()) error.value = message;
  } finally {
    if (current()) busy.value = false;
  }
}

const status = () => callPatientIdentity36("status");
const load = () => run(status, "No pudimos consultar el estado. Inténtalo de nuevo.");
function start() {
  if (!consent.value) return;
  return run(async () => {
    await callPatientIdentity36("start", { biometricConsent: true, consentVersion: identity.value.consentVersion });
    return status();
  }, "No pudimos iniciar la simulación. Puedes reintentar.");
}
function verify() {
  return run(async () => {
    await callPatientIdentity36("verify", { reference: identity.value.reference });
    return status();
  }, "No pudimos completar el cotejo simulado. Puedes reintentar.");
}

function revoke() {
  confirmRevoke.value = false;
  return run(async () => {
    await callPatientIdentity36("revoke", { reference: identity.value.reference });
    return status();
  }, "No pudimos confirmar el retiro. Actualiza el estado o reintenta.");
}

function continueFlow() {
  if (identity.value?.canContinue && !busy.value) {
    return router.replace(identityReturnPath(route.query.redirect));
  }
}

onMounted(load);
onUnmounted(() => { mounted = false; });
</script>
