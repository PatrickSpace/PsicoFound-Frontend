<template>
  <v-card tag="section" variant="outlined" class="pa-4 my-4">
    <h2 class="text-h6 mb-2">Baja del perfil profesional</h2>
    <v-alert v-if="error" role="alert" type="error" class="mb-3">{{ error }}</v-alert>
    <p v-if="state" role="status" class="mb-3">{{ labels[state.status] }}</p>
    <v-btn v-if="state?.status === 'active'" variant="tonal" :disabled="busy" @click="dialog = 'start'">
      Iniciar baja gradual
    </v-btn>
    <v-btn v-if="state?.status === 'closed'" variant="tonal" :loading="busy" @click="execute('request_reactivation')">
      Solicitar reactivación
    </v-btn>
    <v-list v-if="state?.status === 'closing'">
      <h3 class="text-subtitle-2 pa-3">Citas pendientes</h3>
      <v-list-item v-for="appointment in state.appointments" :key="appointment.id" :title="formatTherapyDate(appointment.startsAt)">
        <template #append>
          <v-btn variant="text" :disabled="busy" @click="preview(appointment.id)">Revisar cancelación</v-btn>
        </template>
      </v-list-item>
    </v-list>
    <v-dialog :model-value="Boolean(dialog)" :persistent="busy" max-width="520" @update:model-value="dialog = ''">
      <v-card :title="dialog === 'start' ? '¿Iniciar baja gradual?' : '¿Cancelar esta cita?'">
        <v-card-text v-if="dialog === 'start'">
          Dejarás de recibir nuevas reservas y podrás atender las citas ya agendadas. Admin revisará la continuidad y las obligaciones antes de cerrar el perfil.
        </v-card-text>
        <v-card-text v-else>
          El paciente podrá pedir otra recomendación. Si hay un pago elegible, la devolución simulada se envía a revisión sin penalidad para el paciente.
        </v-card-text>
        <v-card-actions>
          <v-btn :disabled="busy" @click="dialog = ''">Volver</v-btn>
          <v-btn :loading="busy" @click="accept">Confirmar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-card>
</template>

<script setup>
import { onMounted, ref } from "vue";
import { callFollowup } from "@/services/followupService";
import { formatTherapyDate } from "@/utils/therapyContext";

const state = ref(null);
const error = ref("");
const dialog = ref("");
const busy = ref(false);
const labels = {
  active: "Perfil activo", closing: "En proceso de baja", closed: "Perfil cerrado",
  reactivation_review: "Reactivación en revisión",
};
const call = (action, options = {}) => callFollowup("managePrivacy17Professional", { action, ...options });
let appointmentId = "";
let estimate = null;

onMounted(() => execute("status"));

async function execute(action, options = {}) {
  busy.value = true;
  error.value = "";
  try {
    if (action !== "status") await call(action, options);
    state.value = await call("status");
  } catch (cause) {
    error.value = cause.message;
  } finally {
    busy.value = false;
  }
}

async function preview(id) {
  busy.value = true;
  error.value = "";
  try {
    estimate = await call("preview_cancel", { appointmentId: id });
    appointmentId = id;
    dialog.value = "cancel";
  } catch (cause) {
    error.value = cause.message;
  } finally {
    busy.value = false;
  }
}

async function accept() {
  await (dialog.value === "start" ? execute("start", { confirm: true }) :
    execute("cancel", { confirm: true, appointmentId, quoteId: estimate.quoteId }));
  dialog.value = "";
}
</script>
