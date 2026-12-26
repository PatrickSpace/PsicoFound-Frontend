<template>
  <v-dialog
    v-model="open"
    aria-labelledby="appointment-closure-title"
    max-width="480"
    @after-leave="restoreFocus"
  >
    <v-card>
      <v-card-title id="appointment-closure-title">Cierre de sesión</v-card-title>
      <v-card-text>
        <p role="status" class="font-weight-medium">{{ message }}</p>
        <p v-if="deadline" class="mt-2">Plazo de respuesta hasta el {{ deadline }} · hora de Lima.</p>
        <p v-if="holdsTherapy" class="mt-2">
          La próxima sesión de esta terapia queda en espera mientras el cierre esté pendiente o en revisión.
          Las otras terapias se pueden gestionar por separado.
        </p>
        <p v-if="actions.includes('declare')" class="mt-2">
          Declara el cierre si la sesión concluyó. El paciente puede confirmar o presentar un reclamo en las siguientes 48 horas.
        </p>
        <p v-if="actions.includes('confirm')" class="mt-2">
          Confirma si la sesión se realizó. Si hubo un problema, puedes presentar un reclamo.
        </p>
      </v-card-text>
      <v-card-actions class="flex-wrap">
        <v-spacer />
        <v-btn variant="text" @click="open = false">Cerrar</v-btn>
        <v-btn v-if="retry" variant="tonal" :disabled="Boolean(request)" @click="load()">Actualizar</v-btn>
        <v-btn
          v-for="action in actions"
          :key="action"
          color="secondary"
          variant="tonal"
          :loading="request === action"
          :disabled="Boolean(request)"
          @click="load(action)"
        >{{ labels[action] }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { useAppContextStore } from "@/store/appContext";
import { useAuthStore } from "@/store/auth";
import { manageAppointmentClosure } from "@/services/appointmentClosureService";

const props = defineProps({
  appointment: { type: Object, default: null },
  mode: { type: String, required: true },
});
const open = defineModel({ type: Boolean, required: true });
const route = useRoute();
const appContext = useAppContextStore();
const auth = useAuthStore();
const snapshot = ref(null);
const request = ref("");
const error = ref("");
const retry = ref(false);
let scopeVersion = 0;
let opener = null;

const appointmentId = computed(() => props.appointment?.citaId);
const labels = {
  declare: "Declarar concluida",
  confirm: "Confirmar sesión",
  dispute: "Presentar reclamo",
};
const actions = computed(() => (snapshot.value?.allowedActions || [])
  .filter(action => Object.hasOwn(labels, action)));
const holdsTherapy = computed(() => ["pending_confirmation", "review_required"].includes(snapshot.value?.state));
const formatter = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima", dateStyle: "long", timeStyle: "short",
});
const deadline = computed(() => Number.isSafeInteger(snapshot.value?.deadlineAtMs)
  ? formatter.format(snapshot.value.deadlineAtMs) : "");
const message = computed(() => {
  if (error.value) return error.value;
  if (!snapshot.value) return "Consultando el cierre…";
  switch (snapshot.value.state) {
    case "not_declared": return "El cierre todavía no se ha declarado.";
    case "pending_confirmation": return "Cierre pendiente de confirmación.";
    case "eligible": return snapshot.value.reason === "window_expired"
      ? "El plazo terminó y el cierre quedó registrado." : "La sesión quedó confirmada.";
    case "review_required": return snapshot.value.reason === "patient_dispute"
      ? "El reclamo quedó registrado. El cierre está en revisión." : "El cierre requiere revisión.";
    default: return "El estado del cierre no está disponible.";
  }
});

watch(() => [
  open.value, route.fullPath, auth.currentUser?.uid, appContext.activeMode, props.mode, appointmentId.value,
  props.appointment?.terapiaId, props.appointment?.version, props.appointment?.estado,
], ([visible, path, uid, activeMode, mode, id, therapyId], previous, onCleanup) => {
  scopeVersion++;
  snapshot.value = null;
  request.value = "";
  error.value = "";
  retry.value = false;
  if (!visible) return;
  const [wasVisible, oldPath, oldUid, oldActiveMode, oldMode, oldId, oldTherapy] = previous || [];
  if (!uid || !id || (wasVisible &&
      (path !== oldPath || uid !== oldUid || activeMode !== oldActiveMode || mode !== oldMode ||
        id !== oldId || therapyId !== oldTherapy))) {
    opener = null;
    open.value = false;
    return;
  }
  if (!wasVisible) opener = document.activeElement;
  load();
  const timer = setInterval(() => { if (!error.value) load(); }, 5_000);
  onCleanup(() => {
    scopeVersion++;
    clearInterval(timer);
  });
}, { flush: "sync" });

function restoreFocus() {
  if (!open.value && opener?.isConnected) opener.focus();
  opener = null;
}

async function load(action = "status") {
  if (!open.value || request.value || (action !== "status" && !actions.value.includes(action))) return;
  const scope = scopeVersion;
  request.value = action;
  try {
    const result = await manageAppointmentClosure(
      appointmentId.value, props.mode, action, Number(props.appointment.version || 1),
    );
    if (scope !== scopeVersion) return;
    snapshot.value = result;
    error.value = "";
    retry.value = false;
  } catch (reason) {
    if (scope !== scopeVersion) return;
    snapshot.value = null;
    const unavailable = ["functions/permission-denied", "functions/unauthenticated"].includes(reason.code);
    error.value = unavailable ? "El cierre de esta cita ya no está disponible." :
      "Actualiza el cierre para comprobar su estado antes de volver a intentarlo.";
    retry.value = !unavailable;
  } finally {
    if (scope === scopeVersion) request.value = "";
  }
}
</script>
