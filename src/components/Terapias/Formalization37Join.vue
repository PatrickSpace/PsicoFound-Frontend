<template>
  <v-btn size="small" variant="tonal" :loading="busy" @click="open"><slot /></v-btn>
  <span v-if="error" class="text-caption ml-2" role="alert">{{ error }}</span>
</template>

<script setup>
import { ref } from "vue";
import { callFollowup } from "@/services/followupService";

const props = defineProps({ appointmentId: String });
const busy = ref(false);
const error = ref("");
async function open() {
  if (busy.value) return;
  const tab = window.open("", "_blank");
  if (!tab) {
    error.value = "Permite abrir una pestaña para consultar el enlace.";
    return;
  }
  tab.opener = null;
  busy.value = true;
  error.value = "";
  try {
    const { url } = await callFollowup("getFormalization37Meeting", { appointmentId: props.appointmentId });
    tab.location.replace(url);
  } catch (cause) {
    tab.close();
    error.value = cause.details?.reason === "formalization_37_license_lost"
      ? "Atención bloqueada. La cita requiere revisión operativa."
      : "No se pudo abrir el enlace de la cita.";
  } finally {
    busy.value = false;
  }
}
</script>
