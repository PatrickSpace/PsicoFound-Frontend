<template>
  <v-card class="pa-4 mb-4 card-backgoundcustom" variant="tonal" color="secondary">
    <h2 class="text-h6">{{ professional ? "Orientación para IA" : "Permiso para usar contexto con IA" }}</h2>
    <p v-if="professional" class="text-body-2 mt-2 mb-3">
      Escribe una orientación breve para esta terapia, en un campo separado de tus notas privadas.
      Se usará solo con autorización del paciente.
    </p>
    <p v-else class="text-body-2 mt-2 mb-3">
      Autoriza el uso del diario vigente, la encuesta vinculada, las metas activas y la orientación
      que tu psicólogo prepare para IA en esta terapia. Este permiso es independiente de compartir
      con tu psicólogo o recibir alertas. Puedes retirarlo cuando quieras.
    </p>
    <v-alert v-if="error" class="mb-3" type="error" variant="tonal" density="compact">
      {{ error }}
      <v-btn v-if="!ready" size="small" variant="text" @click="load">Reintentar</v-btn>
    </v-alert>
    <p v-if="busy && !ready" class="text-body-2" role="status">Cargando configuración…</p>
    <template v-if="ready && professional">
      <v-textarea v-model="orientation" label="Orientación para esta terapia" :disabled="busy"
        :maxlength="600" counter rows="2" variant="outlined" auto-grow />
      <p v-if="state.updatedAtMs" class="text-body-2 mb-2">
        Versión {{ state.revision }} · {{ dateFormat.format(state.updatedAtMs) }}
      </p>
      <v-btn :disabled="busy || orientation.trim() === state.text" :loading="busy"
        variant="flat" color="secondary" @click="save('save')">Guardar orientación</v-btn>
    </template>
    <template v-if="ready && !professional">
      <p class="text-body-2 font-weight-medium mb-2" aria-live="polite">
        {{ state.enabled ? "Contexto IA autorizado" : "Contexto IA desactivado" }}
      </p>
      <v-btn v-if="state.enabled" :loading="busy" :disabled="busy" variant="outlined"
        @click="save('revoke')">Retirar permiso de contexto IA</v-btn>
      <v-dialog v-else v-model="confirm" max-width="440" aria-labelledby="ai-context-title">
        <template #activator="{ props }">
          <v-btn v-bind="props" :disabled="busy" variant="flat" color="secondary">Autorizar contexto IA</v-btn>
        </template>
        <v-card class="pa-4">
          <h2 id="ai-context-title" class="text-h6">Autorizar en esta terapia</h2>
          <p class="text-body-2 mt-2">El permiso se aplica a la terapia que tienes seleccionada.</p>
          <v-card-actions class="px-0 flex-wrap">
            <v-btn :disabled="busy" @click="confirm = false">Cancelar</v-btn>
            <v-btn :loading="busy" color="secondary" variant="flat"
              @click="save('grant')">Confirmar permiso de contexto IA</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </template>
    <p v-if="status" class="text-body-2 mt-2 mb-0" role="status">{{ status }}</p>
    <TherapyCrisisAlertConsent v-if="!professional && ready && crisisAlerts28QA"
      :therapy-id="therapyId" />
    <slot v-if="!professional && ready && !busy && state.enabled"
      :revision="state.revision" :reload-consent="load" />
  </v-card>
</template>

<script setup>
import { onMounted, ref } from "vue";
import TherapyCrisisAlertConsent from "@/components/Diary/TherapyCrisisAlertConsent.vue";
import { crisisAlerts28QA, manageAiContextConsent28, manageAiOrientation28 } from "@/services/therapyDiaryPrivacyService";

const props = defineProps({
  therapyId: { type: String, required: true },
  professional: { type: Boolean, default: false },
});
const state = ref({});
const orientation = ref("");
const ready = ref(false);
const busy = ref(false);
const confirm = ref(false);
const status = ref("");
const error = ref("");
const dateFormat = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Lima",
});

function request(action, options) {
  const manage = props.professional ? manageAiOrientation28 : manageAiContextConsent28;
  return manage(props.therapyId, action, options);
}

async function load() {
  ready.value = false;
  busy.value = true;
  error.value = "";
  try {
    state.value = await request("status");
    orientation.value = state.value.text ?? "";
    ready.value = true;
  } catch {
    error.value = "No pudimos cargar la configuración de esta terapia.";
  } finally {
    busy.value = false;
  }
}

async function save(action) {
  busy.value = true;
  error.value = status.value = "";
  try {
    const revision = state.value.revision;
    const options = action === "grant" ? { revision, confirm: true }
      : action === "save" ? { revision, text: orientation.value } : { revision };
    const result = await request(action, options);
    if (action === "save") {
      await load();
    } else {
      state.value = result;
    }
    if (!error.value) {
      status.value = {
        grant: "Permiso de contexto IA guardado.",
        revoke: "Permiso de contexto IA retirado.",
        save: "Orientación guardada.",
      }[action];
    }
  } catch (failure) {
    if (failure?.code === "functions/aborted") {
      await load();
      error.value = "La configuración cambió. Revisa los datos y vuelve a intentarlo.";
    } else {
      error.value = "No pudimos guardar el cambio. Vuelve a intentarlo.";
    }
  } finally {
    confirm.value = false;
    busy.value = false;
  }
}

onMounted(load);
</script>
