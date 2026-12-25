<template>
  <section class="lumis-balance mb-3 px-4 py-2" aria-label="Saldo de Lumis">
    <div class="d-flex align-center justify-space-between ga-2">
      <div class="text-body-2" aria-live="polite">
        <span v-if="status === 'available'">
          <strong>{{ balance.lumis }} Lumis</strong> · {{ balance.percent }}%
        </span>
        <span v-else-if="status === 'loading'">Consultando saldo de Lumis…</span>
        <span v-else-if="status === 'no_grant'">Lumis · Sin recarga todavía</span>
        <span v-else-if="status === 'error'">No pudimos consultar tu saldo de Lumis</span>
        <span v-else>Lumis · Saldo no disponible</span>
      </div>
      <v-btn icon="mdi-refresh" variant="text" size="small" color="secondary"
        aria-label="Actualizar saldo de Lumis" :disabled="status === 'loading'"
        @click="refresh" />
    </div>
    <v-progress-linear v-if="status === 'available'" :model-value="balance.percent"
      color="secondary" height="4" rounded aria-label="Porcentaje de Lumis disponible"
      class="mb-2" />
  </section>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { getPatientLumisBalance } from "@/services/therapyDiaryPrivacyService";

const props = defineProps({ therapyId: { type: String, required: true } });
const balance = ref(null);
const status = ref("loading");
let requestId = 0;

async function refresh() {
  const id = ++requestId;
  balance.value = null;
  status.value = "loading";
  try {
    const result = await getPatientLumisBalance(props.therapyId);
    if (id !== requestId) return;
    if (result?.version !== 1) {
      status.value = "unavailable";
      return;
    }
    balance.value = result;
    status.value = result.status;
  } catch (error) {
    if (id !== requestId) return;
    status.value = ["functions/permission-denied", "functions/failed-precondition"].includes(error.code)
      ? "unavailable" : "error";
  }
}

function refreshOnReturn() {
  if (!document.hidden) refresh();
}

onMounted(() => {
  refresh();
  document.addEventListener("visibilitychange", refreshOnReturn);
});
onBeforeUnmount(() => {
  requestId += 1;
  document.removeEventListener("visibilitychange", refreshOnReturn);
});
</script>

<style scoped>
.lumis-balance {
  max-width: 26rem;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.16);
  border-radius: 12px;
}
</style>
