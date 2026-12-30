<template>
  <section v-if="slotId" class="pa-4" aria-label="Consentimiento informado de prueba">
    <h3 class="text-subtitle-1">Consentimiento informado sintético QA</h3>
    <p v-if="document">Profesional: {{ document.therapistId }} · Modalidad: {{ document.modality }}</p>
    <p v-if="busy" role="status">Consultando consentimiento de prueba…</p>
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}
      <v-btn variant="text" @click="refresh">Reintentar</v-btn>
    </v-alert>
    <template v-if="document && !document.accepted">
      <p>{{ document.content }}</p>
      <p>Versión {{ document.version }}. Si cambia el contexto se requiere nueva aceptación.</p>
      <v-checkbox v-model="checked" label="Confirmo la aceptación ficticia para este contexto." />
      <v-btn :disabled="!checked || busy" @click="accept">Aceptar documento de prueba</v-btn>
    </template>
    <p v-else-if="document?.accepted" role="status">Aceptación de prueba vigente para este contexto.</p>
  </section>
</template>
<script setup>
import { onBeforeUnmount, ref, watch } from "vue";
import { callFollowup } from "@/services/followupService";
const props = defineProps({ slotId: { type: String, default: "" }, professional: { type: String, default: "" }, modality: { type: String, default: "" } });
const emit = defineEmits(["ready"]);
const document = ref(null), checked = ref(false), busy = ref(false), error = ref("");
let generation = 0;
async function refresh() {
  const seq = ++generation, slotId = props.slotId;
  document.value = null; checked.value = false; error.value = ""; emit("ready", false);
  if (!slotId) return;
  busy.value = true;
  try {
    const result = await callFollowup("manageInformedConsent35Qa", { action: "status", slotId });
    if (seq !== generation) return;
    document.value = result; emit("ready", result.accepted === true);
  } catch { if (seq === generation) error.value = "No se pudo consultar el documento de prueba."; }
  finally { if (seq === generation) busy.value = false; }
}
async function accept() {
  if (!checked.value || !document.value || busy.value) return;
  const seq = generation, slotId = props.slotId, { version, digest } = document.value;
  busy.value = true; error.value = "";
  try {
    const result = await callFollowup("manageInformedConsent35Qa", { action: "accept", slotId, version, digest, accepted: true });
    if (seq !== generation) return;
    document.value = result; emit("ready", result.accepted === true);
  } catch { if (seq === generation) { document.value = null; emit("ready", false); error.value = "Cambió el contexto o el documento. Vuelve a revisarlo."; } }
  finally { if (seq === generation) busy.value = false; }
}
watch(() => [props.slotId, props.professional, props.modality], refresh, { immediate: true });
onBeforeUnmount(() => { generation++; emit("ready", false); });
defineExpose({ refresh });
</script>
