<template>
  <v-dialog
    v-model="open"
    aria-labelledby="appointment-presence-title"
    max-width="440"
    @after-leave="restoreFocus"
  >
    <v-card>
      <v-card-title id="appointment-presence-title">Registro de presencia</v-card-title>
      <v-card-text>
        <p class="mb-3">Registra tu llegada entre la hora prevista y 15 minutos después. La realización se registra por separado.</p>
        <p v-if="windowLabel" class="text-body-2 mb-3">{{ windowLabel }} · hora de Lima</p>
        <p role="status" aria-live="polite" class="font-weight-medium">{{ message }}</p>
      </v-card-text>
      <v-card-actions class="flex-wrap">
        <v-spacer />
        <v-btn variant="text" @click="open = false">Cerrar</v-btn>
        <v-btn
          v-if="canRegister || operation === 'present'"
          color="secondary"
          variant="tonal"
          :disabled="Boolean(operation)"
          :loading="operation === 'present'"
          @click="register"
        >Estoy presente</v-btn>
        <v-btn
          v-else-if="retry"
          color="secondary"
          variant="tonal"
          :disabled="Boolean(operation)"
          @click="refresh"
        >Actualizar</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useAuthStore } from "@/store/auth";
import {
  getAppointmentPresence,
  registerAppointmentPresence,
} from "@/services/appointmentPresenceService";

const props = defineProps({
  appointment: { type: Object, default: null },
  mode: { type: String, required: true },
});
const open = defineModel({ type: Boolean, required: true });
const route = useRoute();
const auth = useAuthStore();
const snapshot = ref(null);
const operation = ref("");
const error = ref("");
const retry = ref(false);
let generation = 0;
let opener = null;

const appointmentId = computed(() => props.appointment?.citaId);
const canRegister = computed(() => snapshot.value?.state === "collecting" &&
  snapshot.value.recordedAtMs == null && Number.isSafeInteger(snapshot.value.startAtMs));
const formatter = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const windowLabel = computed(() => {
  const { startAtMs, endsAtMs } = snapshot.value || {};
  if (!Number.isSafeInteger(startAtMs) || !Number.isSafeInteger(endsAtMs)) return "";
  return `De ${formatter.format(startAtMs)} a ${formatter.format(endsAtMs)}`;
});
const message = computed(() => {
  if (error.value) return error.value;
  const state = snapshot.value;
  if (!state) return "Consultando el horario de la cita…";
  if (Number.isSafeInteger(state.recordedAtMs)) return "Tu presencia quedó registrada.";
  if (state.state === "pending") return "Espera hasta la hora prevista.";
  if (state.state === "collecting") return "Ya puedes registrar tu presencia.";
  if (["one_sided_evidence", "no_presence_evidence"].includes(state.reason)) {
    return "El plazo para registrar tu presencia terminó.";
  }
  return "El registro de presencia requiere revisión.";
});

watch(() => [
  open.value, route.fullPath, auth.currentUser?.uid, props.mode,
  appointmentId.value, props.appointment?.terapiaId, props.appointment?.estado,
  props.appointment?.version, props.appointment?.startAtIso,
], ([visible, path, uid, mode], previous, onCleanup) => {
  generation++;
  operation.value = "";
  snapshot.value = null;
  error.value = "";
  retry.value = false;
  if (!visible) return;
  const [wasVisible, previousPath, previousUid, previousMode] = previous || [];
  if (!uid || !appointmentId.value || props.appointment?.estado !== "confirmada" ||
      (wasVisible && (path !== previousPath || uid !== previousUid || mode !== previousMode))) {
    opener = null;
    open.value = false;
    return;
  }
  if (!wasVisible) opener = document.activeElement;
  refresh();
  const timer = setInterval(() => {
    if (!error.value) refresh();
  }, 5_000);
  onCleanup(() => {
    generation++;
    clearInterval(timer);
  });
}, { flush: "sync" });

function restoreFocus() {
  if (!open.value && opener?.isConnected) opener.focus();
  opener = null;
}

function showError(reason) {
  snapshot.value = null;
  const denied = ["functions/permission-denied", "functions/unauthenticated"].includes(reason.code);
  error.value = denied ? "El registro de presencia ya no está disponible." :
    "No pudimos consultar el registro. Actualiza para volver a intentarlo.";
  retry.value = !denied;
}

async function refresh() {
  if (!open.value || operation.value) return;
  const request = generation;
  operation.value = "status";
  try {
    const result = await getAppointmentPresence(appointmentId.value, props.mode);
    if (request !== generation) return;
    snapshot.value = result;
    error.value = "";
    retry.value = false;
  } catch (reason) {
    if (request === generation) showError(reason);
  } finally {
    if (request === generation) operation.value = "";
  }
}

async function register() {
  if (!open.value || operation.value || !canRegister.value) return;
  const request = generation;
  operation.value = "present";
  try {
    const result = await registerAppointmentPresence(
      appointmentId.value, props.mode, snapshot.value.startAtMs,
    );
    if (request === generation) snapshot.value = result;
  } catch (reason) {
    if (request !== generation) return;
    if (["functions/aborted", "functions/failed-precondition"].includes(reason.code)) {
      snapshot.value = null;
      operation.value = "";
      await refresh();
    } else {
      showError(reason);
    }
  } finally {
    if (request === generation) operation.value = "";
  }
}
</script>
