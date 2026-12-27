<template>
  <v-container class="py-8">
    <v-card class="mx-auto pa-5" max-width="720">
      <h1 class="text-h5 mb-3">Términos simulados del paciente</h1>
      <p class="mb-4">Prueba con datos ficticios. El texto de esta pantalla no es contractual.</p>
      <v-progress-linear v-if="busy" indeterminate aria-label="Cargando términos" />
      <v-alert v-if="error" type="error" variant="tonal" class="my-4">
        {{ error }}
        <v-btn variant="text" @click="load">Actualizar términos</v-btn>
      </v-alert>
      <template v-if="status">
        <p v-if="status.accepted" role="status" class="mb-3">Tu aceptación está vigente.</p>
        <p v-else-if="status.receipts.length" class="mb-3">
          Hay un cambio sustancial. Revisa y acepta la nueva versión para continuar con la encuesta o reservar.
        </p>
        <p class="text-body-2">Versión {{ status.document.version }}</p>
        <p class="terms-text my-3">{{ status.document.content }}</p>
        <template v-if="!status.accepted">
          <v-checkbox v-model="checked" label="He leído y acepto estos términos de prueba" :disabled="busy" />
          <v-btn color="primary" :disabled="!checked || busy || Boolean(error)" @click="accept">
            Confirmar aceptación
          </v-btn>
        </template>
        <v-btn v-else color="primary" :to="termsReturnPath(route.query.redirect)">Continuar</v-btn>
        <div v-if="status.receipts.length" class="mt-4">
          <h2 class="text-subtitle-1">Mis copias aceptadas</h2>
          <v-btn v-for="receipt in status.receipts" :key="receipt.version" class="d-block mb-2"
            variant="tonal" @click="download(receipt)">
            Descargar copia {{ receipt.version }}
          </v-btn>
        </div>
      </template>
      <p class="mt-6">Puedes seguir usando tus citas contratadas y acceder a privacidad y soporte.</p>
      <v-btn variant="text" to="/sesiones">Ir a mis sesiones</v-btn>
      <v-btn variant="text" to="/configuracion">Cuenta y privacidad</v-btn>
    </v-card>
  </v-container>
</template>

<script setup>
import { onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import { callPatientTerms35, termsReturnPath } from "@/services/patientTerms35Service";

const route = useRoute();
const busy = ref(false);
const checked = ref(false);
const error = ref("");
const status = ref(null);

async function load() {
  if (busy.value) return;
  busy.value = true;
  status.value = null;
  checked.value = false;
  error.value = "";
  try {
    status.value = await callPatientTerms35("status");
  } catch {
    error.value = "No pudimos cargar los términos de prueba.";
  } finally {
    busy.value = false;
  }
}

async function accept() {
  if (!checked.value || busy.value || !status.value) return;
  busy.value = true;
  const { version, digest } = status.value.document;
  try {
    await callPatientTerms35("accept", { version, digest, accepted: true });
  } catch {
    error.value = "No pudimos confirmar esta versión. Actualiza los términos y vuelve a revisarlos.";
    checked.value = false;
    return;
  } finally {
    busy.value = false;
  }
  await load();
}

function download(receipt) {
  const content = [receipt.content, `Versión ${receipt.version}`,
    `Aceptado (UTC) ${receipt.acceptedAt}`, `SHA-256 ${receipt.digest}`].join("\n\n");
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `terminos-prueba-${receipt.version}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

onMounted(load);
</script>

<style scoped>
.terms-text {
  white-space: pre-wrap;
}
</style>
