<template>
  <LayoutDefault layout>
    <v-container class="pa-0">
      <header class="page-header">
        <div class="page-header__row">
          <div>
            <h1 class="text-h4 font-weight-bold">Mis ingresos y liquidaciones QA</h1>
            <p v-if="nextCutoff" class="mt-2">Próximo corte {{ nextCutoff }} · hora de Lima</p>
          </div>
          <v-btn variant="tonal" :loading="loading" @click="load()">Actualizar</v-btn>
        </div>
      </header>
      <v-tabs v-model="tab" aria-label="Ingresos del profesional" class="mb-4">
        <v-tab value="operations">Movimientos</v-tab>
        <v-tab value="history">Historial de liquidaciones</v-tab>
      </v-tabs>
      <v-alert v-if="error" type="error" variant="tonal" class="mb-3">{{ error }}</v-alert>
      <v-progress-linear v-if="loading" indeterminate aria-label="Consultando ingresos" />
      <p v-if="!loading && !error && !items.length" role="status">No hay registros de prueba para mostrar.</p>
      <ul class="income-list">
        <li v-for="item in items" :key="item.id">
          <v-card variant="outlined" class="mb-3">
            <v-card-text class="income-row">
              <div>
                <strong>{{ tab === 'history' ? 'Corte ' + item.cutoffDate : (concepts[item.concept] || 'Operación de sesión') }}</strong>
                <p v-if="tab === 'operations'" class="text-caption">Operación {{ item.id }}</p>
                <p v-if="item.adjustmentRequired" class="text-warning">Ajuste en revisión</p>
                <p v-if="item.deductionMinor > 0">Descuento de pasarela {{ money(item.deductionMinor) }}</p>
              </div>
              <div>
                <p v-if="Number.isSafeInteger(item.amountMinor)" class="font-weight-bold">{{ money(item.amountMinor) }}</p>
                <v-chip size="small" variant="tonal" :color="colors[item.state]">{{ states[item.state] }}</v-chip>
              </div>
              <v-btn v-if="tab === 'history' || item.draftId" variant="tonal" @click="open(item)">
                Ver liquidación
              </v-btn>
            </v-card-text>
          </v-card>
        </li>
      </ul>
      <v-btn v-if="cursor" variant="text" :loading="loading" @click="load(cursor)">Cargar más</v-btn>

      <v-dialog :model-value="Boolean(selected)" aria-labelledby="own-settlement-title" max-width="620"
        scrollable @update:model-value="close">
        <v-card v-if="selected">
          <v-card-title id="own-settlement-title">Detalle de mi liquidación</v-card-title>
          <v-card-text>
            <v-alert v-if="detailError" type="error" variant="tonal" class="mb-3">{{ detailError }}</v-alert>
            <v-progress-linear v-if="detailLoading" indeterminate aria-label="Consultando liquidación" />
            <template v-if="detail">
              <p><strong>Corte {{ detail.cutoffDate }}</strong> · {{ money(detail.amountMinor) }}</p>
              <v-chip class="my-3" size="small" variant="tonal" :color="colors[detail.state]">{{ states[detail.state] }}</v-chip>
              <p v-if="detail.expectedDate && !detail.confirmation">Fecha esperada {{ detail.expectedDate }} · Lima</p>
              <v-alert v-if="detail.adjustmentRequired" type="warning" variant="tonal" class="my-3">
                Ajuste en revisión. Se conserva la constancia original.
              </v-alert>
              <section v-if="detail.confirmation" class="confirmation my-4" aria-label="Constancia financiera">
                <h2 class="text-subtitle-1 font-weight-bold">Constancia financiera de pago simulado</h2>
                <p>Documento no tributario de QA</p>
                <p>{{ detail.confirmation.code }} · {{ money(detail.confirmation.amountMinor) }}</p>
                <p>{{ formatAgendaInstant(new Date(detail.confirmation.atMs)) }}</p>
              </section>
              <h2 class="text-subtitle-1 font-weight-bold my-3">Partidas del corte</h2>
              <ul class="income-list">
                <li v-for="item in detail.items" :key="item.id" class="income-line py-2">
                  <strong>{{ concepts[item.concept] || 'Partida' }} · {{ money(item.amountMinor) }}</strong>
                  <p class="text-caption">Cita {{ item.id }}</p>
                  <p v-if="item.deductionMinor > 0">Descuento de pasarela {{ money(item.deductionMinor) }}</p>
                </li>
              </ul>
              <v-btn v-if="detail.next" variant="text" :loading="detailLoading" @click="loadDetail(detail.next)">Ver más partidas</v-btn>
            </template>
          </v-card-text>
          <v-card-actions class="flex-wrap">
            <v-btn variant="text" :disabled="detailLoading" @click="loadDetail()">Actualizar detalle</v-btn>
            <v-spacer />
            <v-btn variant="text" @click="close">Cerrar</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </v-container>
  </LayoutDefault>
</template>

<script setup>
import { onBeforeUnmount, ref, watch } from "vue";
import LayoutDefault from "@/components/Layout/Layoutmain.vue";
import { getProfessionalSettlement } from "@/services/professionalSettlement33Service";
import { useAppContextStore } from "@/store/appContext";
import { useAuthStore } from "@/store/auth";
import { formatAgendaInstant } from "@/utils/dateTime";
import { formatPaymentAmount } from "@/utils/paymentRates";

const context = useAppContextStore();
const auth = useAuthStore();
const states = { pending: "Pendiente de confirmación", available: "Disponible", retained: "Retenido", paid: "Pagado en simulación" };
const colors = { pending: "info", available: "success", retained: "warning", paid: "secondary" };
const concepts = { completed: "Sesión realizada", patient_absent: "Penalidad por inasistencia" };
const money = amount => Number.isSafeInteger(amount) ? formatPaymentAmount(amount) : "Importe por verificar";
const tab = ref("operations");
const items = ref([]);
const cursor = ref(null);
const nextCutoff = ref(null);
const loading = ref(false);
const error = ref("");
const selected = ref(null);
const detail = ref(null);
const detailLoading = ref(false);
const detailError = ref("");
let listScope = 0;
let detailScope = 0;

function errorMessage(error) {
  return ["functions/permission-denied", "functions/failed-precondition", "functions/unauthenticated"].includes(error?.code)
    ? "Tus ingresos QA no están disponibles para este perfil."
    : "No pudimos consultar tus ingresos. Vuelve a intentarlo.";
}

async function load(after = null) {
  const scope = ++listScope;
  if (!after) {
    items.value = [];
    cursor.value = null;
  }
  error.value = "";
  loading.value = false;
  if (!auth.currentUser?.uid || context.activeMode !== "psychologist") return;
  loading.value = true;
  try {
    const result = await getProfessionalSettlement(tab.value, after ? { after } : {});
    if (scope !== listScope) return;
    const rows = [...items.value, ...result.items];
    items.value = tab.value === "history" ?
      rows.sort((a, b) => b.cutoffDate.localeCompare(a.cutoffDate)) : rows;
    cursor.value = result.next;
    if (result.nextCutoffDate) nextCutoff.value = result.nextCutoffDate;
  } catch (cause) {
    if (scope !== listScope) return;
    items.value = [];
    cursor.value = null;
    nextCutoff.value = null;
    error.value = errorMessage(cause);
  } finally {
    if (scope === listScope) loading.value = false;
  }
}

function open(item) {
  selected.value = tab.value === "history" ? item.id : item.draftId;
  loadDetail();
}

function close() {
  detailScope++;
  selected.value = null;
  detail.value = null;
  detailError.value = "";
  detailLoading.value = false;
}

async function loadDetail(after = null) {
  const scope = ++detailScope;
  if (!after) detail.value = null;
  detailError.value = "";
  detailLoading.value = true;
  try {
    const result = await getProfessionalSettlement("detail", { draftId: selected.value, ...(after ? { after } : {}) });
    if (scope !== detailScope) return;
    if (after) result.items = [...detail.value.items, ...result.items];
    detail.value = result;
    if (tab.value === "history") {
      items.value = items.value.map(row => row.id === result.id ? { ...row, state: result.state, adjustmentRequired: result.adjustmentRequired } : row);
    }
  } catch (cause) {
    if (scope !== detailScope) return;
    detail.value = null;
    detailError.value = errorMessage(cause);
  } finally {
    if (scope === detailScope) detailLoading.value = false;
  }
}
watch(() => [auth.currentUser?.uid, context.activeMode], () => {
  close();
  nextCutoff.value = null;
  load();
}, { immediate: true, flush: "sync" });
watch(tab, () => { close(); load(); });
onBeforeUnmount(() => { listScope++; detailScope++; });
</script>

<style scoped>
.income-list { list-style: none; padding: 0; }
.income-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); align-items: center; gap: 12px; }
.income-row .v-btn { justify-self: start; }
.income-row p, .income-line p { overflow-wrap: anywhere; }
.income-line { border-bottom: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); }
.confirmation { border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); border-radius: 12px; padding: 16px; }
</style>
