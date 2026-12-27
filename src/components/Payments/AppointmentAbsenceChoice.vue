<template>
  <v-dialog v-model="open" :persistent="request === 'choose'" max-width="480" aria-labelledby="absence-choice-title">
    <template #activator="{ props: activator }">
      <v-btn v-bind="activator" color="secondary" variant="tonal" size="small">Consultar resolución de la cita (QA)</v-btn>
    </template>
    <v-card>
      <v-card-title id="absence-choice-title">Resolución de la cita (QA)</v-card-title>
      <v-card-text>
        <p v-if="message" role="status">{{ message }}</p>
        <template v-if="eligible">
          <p>El 100 % de tu pago es elegible por inasistencia confirmada de tu profesional.</p>
          <p class="mt-2 font-weight-bold">{{ formatPaymentAmount(result.amounts.patientReturnMinor) }}</p>
          <p v-if="saved" class="mt-3" role="status">
            {{ options[result.choice] }} · Pendiente de procesamiento.
          </p>
          <template v-else>
            <fieldset class="choice-options my-3" :disabled="Boolean(request)">
              <legend>Elige cómo recibir el importe</legend>
              <label v-for="(label, value) in options" :key="value" class="d-flex align-center ga-2 py-2">
                <input v-model="choice" type="radio" :name="'absence-' + operationId" :value="value" />
                {{ label }}
              </label>
            </fieldset>
            <p>Tu elección quedará pendiente de procesamiento. Una vez registrada, no podrás cambiarla aquí.</p>
          </template>
        </template>
      </v-card-text>
      <v-card-actions class="flex-wrap">
        <v-spacer />
        <v-btn variant="text" :disabled="request === 'choose'" @click="open = false">Cerrar</v-btn>
        <v-btn v-if="retry" variant="tonal" :disabled="Boolean(request)" @click="load()">Actualizar estado</v-btn>
        <v-btn
          v-if="eligible && !saved"
          color="secondary"
          variant="tonal"
          :loading="request === 'choose'"
          :disabled="Boolean(request) || !choice"
          @click="load('choose')"
        >Confirmar elección</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { formatPaymentAmount } from "@/utils/paymentRates";
import { getAppointmentAbsenceChoice, registerAppointmentAbsenceChoice } from "@/services/appointmentAbsenceService";

const props = defineProps({ operationId: { type: String, required: true } });
const open = ref(false);
const result = ref(null);
const choice = ref(null);
const request = ref("");
const error = ref("");
const retry = ref(false);
let scope = 0;
const options = { credit: "Saldo reutilizable", refund: "Devolución al medio de pago original" };
const eligible = computed(() => result.value?.outcome === "psychologist_absent" &&
  ["patient_choice_required", "credit_eligible", "refund_eligible"].includes(result.value.eligibility) &&
  result.value.amounts?.currency === "PEN" && Number.isSafeInteger(result.value.amounts.patientReturnMinor) &&
  result.value.amounts.patientReturnMinor > 0);
const saved = computed(() => eligible.value && Object.hasOwn(options, result.value.choice));
const message = computed(() => error.value || (!result.value ? "Consultando la resolución…" :
  eligible.value ? "" : "Por ahora no hay una elección disponible para esta cita."));

watch(open, (visible, _previous, onCleanup) => {
  result.value = null;
  choice.value = null;
  request.value = "";
  error.value = "";
  retry.value = false;
  if (!visible) return;
  onCleanup(() => { scope++; });
  load();
}, { flush: "sync" });

async function load(action = "status") {
  if (!open.value || request.value ||
      (action === "choose" && (!eligible.value || saved.value || !choice.value))) return;
  const current = scope;
  request.value = action;
  error.value = "";
  try {
    const next = await (action === "choose"
      ? registerAppointmentAbsenceChoice(props.operationId, result.value.version, choice.value)
      : getAppointmentAbsenceChoice(props.operationId));
    if (current !== scope) return;
    result.value = next;
    retry.value = false;
  } catch (cause) {
    if (current !== scope) return;
    result.value = null;
    choice.value = null;
    const unavailable = ["functions/permission-denied", "functions/unauthenticated",
      "functions/failed-precondition"].includes(cause?.code);
    error.value = unavailable ? "Por ahora no hay una elección disponible para esta cita." :
      "No pudimos comprobar el estado de tu elección. Actualízalo antes de volver a intentarlo.";
    retry.value = !unavailable;
  } finally {
    if (current === scope) request.value = "";
  }
}
</script>

<style scoped>
.choice-options { border: 0; padding: 0; }
</style>
