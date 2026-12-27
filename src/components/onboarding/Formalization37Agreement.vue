<template>
  <section aria-label="Acuerdo de prueba QA" class="mb-5">
    <v-alert v-if="error" role="alert" type="error" variant="tonal" class="mb-3">{{ error }}</v-alert>
    <template v-if="state?.enrolled">
      <p class="mb-3" role="status">
        {{ state.review === "approved" ? "Revisión documental aprobada." : "Revisión documental pendiente de aprobación." }}
      </p>
      <div v-if="state.agreement">
        <h2 class="text-h6 mb-2">Acuerdo y anexos de prueba</h2>
        <p class="agreement-text pa-3 mb-3">{{ state.agreement.text }}</p>
        <template v-if="!state.accepted">
          <v-checkbox v-model="confirmed" :disabled="busy"
            label="Leí el acuerdo y sus anexos y acepto esta versión de prueba." />
          <v-btn :disabled="!confirmed || busy" color="primary" @click="accept">Aceptar versión de prueba</v-btn>
        </template>
        <template v-else>
          <p role="status" class="mb-2">Aceptación de prueba registrada.</p>
          <v-btn color="primary" :disabled="busy" @click="openWorkspace">Ir a mi vista profesional</v-btn>
        </template>
      </div>
      <div class="d-flex flex-wrap ga-2 mt-3">
        <v-btn v-for="version in state.copies" :key="version" :disabled="busy" variant="tonal"
          @click="download(version)">Descargar copia {{ version }}</v-btn>
        <v-btn variant="text" :disabled="busy" @click="load">Actualizar acuerdo</v-btn>
      </div>
    </template>
  </section>
</template>

<script setup>
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { auth } from "@/plugins/Firebase/firebase";
import { callAgreement37 as call } from "@/services/formalization37Service";
import { useAppContextStore } from "@/store/appContext";

const emit = defineEmits(["enrolled"]);
const state = ref(null);
const confirmed = ref(false);
const busy = ref(false);
const error = ref("");
const router = useRouter();
const appContext = useAppContextStore();

async function run(operation) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  const uid = auth.currentUser?.uid;
  try {
    await operation(uid);
  } catch {
    if (auth.currentUser?.uid === uid) {
      error.value = "No pudimos completar la operación. Consulta el estado y la versión vigentes.";
    }
  } finally {
    busy.value = false;
  }
}

async function refresh(uid) {
  const value = await call("status");
  if (auth.currentUser?.uid !== uid) return;
  state.value = value;
  confirmed.value = false;
  emit("enrolled", value.enrolled);
}

function load() { return run(refresh); }
function accept() {
  if (!confirmed.value || !state.value?.agreement) return;
  const { version, integrity } = state.value.agreement;
  return run(async (uid) => {
    await call("accept", { version, integrity, confirmed: true });
    await refresh(uid);
  });
}
function download(version) {
  return run(async (uid) => {
    const copy = await call("copy", { version });
    if (auth.currentUser?.uid !== uid) return;
    const receipt = `\nReferencia: ${copy.reference}\nFecha de aceptación: ${new Date(copy.acceptedAtMs).toISOString()}\nSHA-256 del acuerdo: ${copy.integrity}\n`;
    const href = URL.createObjectURL(new Blob([copy.text, receipt], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = `acuerdo-prueba-${copy.version}.txt`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(href), 0);
  });
}
function openWorkspace() {
  return run(async (uid) => {
    await appContext.loadForUser(uid, { force: true });
    if (uid !== auth.currentUser?.uid || !appContext.hasPsychologistAccess) return;
    appContext.setActiveMode("psychologist");
    await router.replace("/psicologo/sesiones");
  });
}
onMounted(load);
</script>

<style scoped>
.agreement-text { white-space: pre-wrap; border: 1px solid currentColor; border-radius: 8px; }
</style>
