<template>
  <v-card class="pa-4 card-backgoundcustom" variant="text" elevation="2">
    <v-card-title class="px-0">Consultorios y tarifas</v-card-title>
    <p class="text-body-2 mb-4">Elige una tarifa del catálogo por consultorio y, si atiendes online, otra para esa modalidad. Usa solo direcciones profesionales: se mostrarán al ofrecer un horario presencial.</p>
    <v-progress-linear v-if="busy" indeterminate aria-label="Cargando consultorios y tarifas" class="mb-4" />
    <v-alert v-if="error" type="error" variant="tonal" class="mb-4">{{ error }}</v-alert>
    <v-alert v-if="saved" type="success" variant="tonal" class="mb-4">Configuración guardada para próximas reservas.</v-alert>
    <v-select v-model="onlineId" :items="options" :label="exploratorySessionsEnabled ? 'Tarifa regular online (opcional)' : 'Tarifa online (opcional)'" clearable
      variant="outlined" :disabled="busy || saving" />
    <v-select v-if="exploratorySessionsEnabled && onlineId" v-model="onlineExploratoryId" :items="options"
      label="Tarifa exploratoria online" variant="outlined" :disabled="busy || saving" />
    <fieldset v-for="(office, index) in offices" :key="office.id" class="office-fieldset mb-4 pa-3">
      <legend class="px-2">Consultorio {{ index + 1 }}</legend>
      <v-text-field v-model="office.name" label="Nombre del consultorio" maxlength="80" variant="outlined" :disabled="busy || saving" />
      <v-text-field v-model="office.address" label="Dirección profesional" maxlength="200" variant="outlined" :disabled="busy || saving" />
      <v-text-field v-model="office.district" label="Distrito (opcional)" maxlength="60" variant="outlined" :disabled="busy || saving" />
      <v-select v-model="office.rateId" :items="options"  :label="exploratorySessionsEnabled ? 'Tarifa regular del consultorio' : 'Tarifa de este consultorio'" variant="outlined" :disabled="busy || saving" />
      <v-select v-if="exploratorySessionsEnabled" v-model="office.exploratoryId" :items="options"
        label="Tarifa exploratoria del consultorio" variant="outlined" :disabled="busy || saving" />
      <v-btn type="button" variant="text" :disabled="busy || saving" @click="offices.splice(index, 1)">Quitar consultorio</v-btn>
    </fieldset>
    <p v-if="exploratorySessionsEnabled" class="text-caption mb-3">El importe exploratorio y el regular deben ser distintos en cada sede o modalidad.</p>
    <div class="d-flex flex-wrap ga-3">
      <v-btn variant="tonal" :disabled="busy || saving || offices.length >= 12" @click="addOffice">Agregar consultorio</v-btn>
      <v-btn variant="text" :disabled="busy || saving" @click="load">Recargar</v-btn>
      <v-btn class="pf-btn-primary" :loading="saving" :disabled="!canSave" @click="save">Guardar configuración</v-btn>
    </div>
    <p class="text-caption mt-3">Las citas ya reservadas mantienen su precio. Si editas o quitas una sede, cierra y vuelve a crear sus horarios disponibles cuando corresponda.</p>
  </v-card>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { exploratorySessionsEnabled, getBookingOffers, saveBookingOffers, watchPaymentRates } from "@/services/paymentService";
import { getCallableErrorMessage } from "@/services/onboardingService";
import { formatPaymentAmount } from "@/utils/paymentRates";

const props = defineProps({ therapistId: { type: String, required: true } });
const loading = ref(true);
const loadingRates = ref(true);
const saving = ref(false);
const saved = ref(false);
const error = ref("");
const ratesError = ref(false);
const version = ref(null);
const rates = ref([]);
const offices = ref([]);
const onlineId = ref(null);
const onlineExploratoryId = ref(null);
const busy = computed(() => loading.value || loadingRates.value);
const available = computed(() => rates.value.filter((r) => r.active && !r.isTest && r.amountMinor > 0 && /^https:\/\//.test(r.paymentUrl || "")));
const options = computed(() => available.value.map((r) => ({ value: r.id, title: `${formatPaymentAmount(r.amountMinor)} · ${r.name}` })));
const selection = (id) => {
  const rate = available.value.find((r) => r.id === id);
  return rate ? { rateId: rate.id, rateVersion: rate.version } : null;
};
function distinctRates(regularId, exploratoryId) {
  const regular = available.value.find((r) => r.id === regularId);
  const exploratory = available.value.find((r) => r.id === exploratoryId);
  return Boolean(regular && exploratory && regular.amountMinor !== exploratory.amountMinor);
}
function offerSelection(regularId, exploratoryId) {
  return { ...selection(regularId), ...(exploratoryId ? {exploratory: selection(exploratoryId)} : {}) };
}
const canSave = computed(() => !busy.value && !saving.value && !ratesError.value && version.value !== null &&
  (onlineId.value || offices.value.length) && (!onlineId.value || (selection(onlineId.value) && (!exploratorySessionsEnabled || distinctRates(onlineId.value, onlineExploratoryId.value)))) &&
  offices.value.every((office) => office.name.trim() && office.address.trim() && selection(office.rateId) &&
    (!exploratorySessionsEnabled || distinctRates(office.rateId, office.exploratoryId))));

let generation = 0;
const stop = watchPaymentRates((data) => {
  rates.value = data;
  loadingRates.value = false;
  ratesError.value = false;
}, () => {
  loadingRates.value = false;
  ratesError.value = true;
  error.value = "No pudimos cargar el catálogo de tarifas.";
});
onBeforeUnmount(() => { generation++; stop(); });

function show(config) {
  version.value = config.version;
  onlineId.value = config.online?.rateId || null;
  onlineExploratoryId.value = config.online?.exploratory?.rateId || null;
  offices.value = config.offices.map((office) => ({ ...office, exploratoryId: office.exploratory?.rateId || null }));
}
async function load() {
  const ticket = ++generation;
  const id = props.therapistId;
  loading.value = true;
  saved.value = false;
  error.value = ratesError.value ? "No pudimos cargar el catálogo de tarifas." : "";
  version.value = null;
  try {
    const config = await getBookingOffers(id);
    if (ticket === generation) show(config);
  } catch (cause) {
    if (ticket === generation) error.value = getCallableErrorMessage(cause, "No pudimos cargar tus consultorios.");
  } finally {
    if (ticket === generation) loading.value = false;
  }
}
watch(() => props.therapistId, load, { immediate: true });
function addOffice() {
  saved.value = false;
  offices.value.push({ id: globalThis.crypto.randomUUID(), name: "", address: "", district: "", rateId: null, exploratoryId: null });
}
async function save() {
  if (!canSave.value) return;
  const ticket = generation;
  saving.value = true;
  saved.value = false;
  error.value = "";
  try {
    const config = await saveBookingOffers(props.therapistId, {
      expectedVersion: version.value,
      online: onlineId.value ? offerSelection(onlineId.value, onlineExploratoryId.value) : null,
      offices: offices.value.map(({id, name, address, district, rateId, exploratoryId}) => ({ id, name, address, district, ...offerSelection(rateId, exploratoryId) })),
    });
    if (ticket === generation) { show(config); saved.value = true; }
  } catch (cause) {
    if (ticket === generation) error.value = getCallableErrorMessage(cause, "No pudimos guardar tus consultorios.");
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.office-fieldset { border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); border-radius: 12px; min-width: 0; }
</style>
