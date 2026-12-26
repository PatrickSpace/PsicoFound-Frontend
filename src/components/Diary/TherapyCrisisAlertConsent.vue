<template>
  <section class="mt-4 pt-3" aria-labelledby="crisis-alert-consent-title">
    <h3 id="crisis-alert-consent-title" class="text-subtitle-1 font-weight-medium">Avisos de apoyo</h3>
    <p class="text-body-2 my-2">
      Si autorizas este permiso, tu psicólogo de esta terapia puede recibir un aviso urgente de prueba
      cuando el chat simulado detecte una señal de crisis. Tu ficha y conversación siguen con sus
      propios permisos. El aviso no garantiza atención inmediata.
    </p>
    <p v-if="error" class="text-body-2" role="alert">{{ error }}</p>
    <p v-if="state" class="text-body-2 mb-2" role="status">
      {{ state.enabled ? "Avisos autorizados para esta terapia" : "Avisos desactivados para esta terapia" }}
    </p>
    <v-btn v-if="state?.enabled" variant="outlined" :loading="busy"
      @click="save('revoke')">Retirar permiso de avisos</v-btn>
    <v-dialog v-else-if="state" v-model="confirm" max-width="440" aria-labelledby="crisis-alert-confirm-title">
      <template #activator="{ props }">
        <v-btn v-bind="props" variant="outlined" :disabled="busy">Autorizar avisos de apoyo</v-btn>
      </template>
      <v-card class="pa-4">
        <h3 id="crisis-alert-confirm-title" class="text-h6">¿Autorizar avisos para esta terapia?</h3>
        <p class="text-body-2 my-2">Puedes retirar el permiso aquí. La ayuda fija sigue disponible sin avisos.</p>
        <v-card-actions class="px-0 flex-wrap">
          <v-btn :disabled="busy" @click="confirm = false">Cancelar</v-btn>
          <v-btn color="secondary" variant="flat" :loading="busy"
            @click="save('grant')">Confirmar permiso de avisos</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
    <v-btn v-else-if="error" size="small" variant="text" @click="load">Reintentar consulta de avisos</v-btn>
  </section>
</template>

<script setup>
import { onMounted, ref } from "vue";
import { manageCrisisAlertConsent28 } from "@/services/therapyDiaryPrivacyService";

const props = defineProps({ therapyId: { type: String, required: true } });
const state = ref(null);
const error = ref("");
const busy = ref(false);
const confirm = ref(false);

async function load() {
  error.value = "";
  try {
    state.value = await manageCrisisAlertConsent28(props.therapyId, "status");
  } catch {
    state.value = null;
    error.value = "No pudimos consultar el permiso de avisos.";
  }
}

async function save(action) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    const options = { revision: state.value.revision };
    if (action === "grant") options.confirm = true;
    state.value = await manageCrisisAlertConsent28(props.therapyId, action, options);
  } catch (failure) {
    await load();
    if (!error.value) {
      error.value = failure?.code === "functions/aborted"
        ? "El permiso cambió. Revisa el estado antes de volver a intentarlo."
        : "No pudimos confirmar el cambio. Revisa el estado del permiso.";
    }
  } finally {
    busy.value = false;
    confirm.value = false;
  }
}

onMounted(load);
</script>
