<template>
  <v-card variant="outlined" class="pa-4 mb-4">
    <h2 class="text-subtitle-1 font-weight-bold">Recordatorio del diario</h2>
    <p class="text-body-2 mb-2">Recibe un aviso aquí, en la campana de Lurems, para esta terapia.</p>
    <v-progress-linear v-if="busy" indeterminate aria-label="Cargando el recordatorio" />
    <v-alert v-if="error" type="error" variant="tonal" class="my-2">
      {{ error }}
      <v-btn v-if="!loaded" variant="text" @click="load">Reintentar</v-btn>
    </v-alert>
    <template v-if="loaded">
      <p role="status" class="text-body-2 mb-2">
        {{ enabled ? "Recordatorio activo" : "Recordatorio desactivado" }}
      </p>
      <v-btn v-if="!editing" variant="tonal" color="secondary" :disabled="busy" @click="edit">
        {{ enabled ? "Editar recordatorio" : "Configurar recordatorio" }}
      </v-btn>
      <v-form v-else @submit.prevent="save">
        <fieldset class="border-0 pa-0 my-2" :disabled="busy">
          <legend>Días del recordatorio</legend>
          <div class="d-flex flex-wrap ga-2">
            <v-checkbox v-for="day in weekdays" :key="day.value" v-model="days"
              :label="day.label" :value="day.value" :disabled="busy" density="compact" hide-details />
          </div>
        </fieldset>
        <v-text-field v-model="time" label="Hora de Lima" type="time"
          :disabled="busy" density="compact" class="mt-3" />
        <v-btn type="submit" color="secondary" :disabled="busy || !time || !days.length">
          {{ enabled ? "Guardar cambios" : "Activar recordatorio" }}
        </v-btn>
        <v-btn variant="text" :disabled="busy" @click="editing = false">Cancelar</v-btn>
      </v-form>
      <v-btn v-if="enabled" variant="text" :disabled="busy" @click="disable">
        Desactivar recordatorio
      </v-btn>
    </template>
  </v-card>
</template>

<script setup>
import { onMounted, ref } from "vue";
import { manageDiaryReminder28 } from "@/services/notificationCenter30Service";

const props = defineProps({ therapyId: { type: String, required: true } });
const weekdays = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"]
  .map((label, index) => ({ label, value: (index + 1) % 7 }));
const loaded = ref(false);
const enabled = ref(false);
const busy = ref(false);
const editing = ref(false);
const error = ref("");
const days = ref([]);
const time = ref("");
let saved;

async function request(action, schedule) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    saved = await manageDiaryReminder28(props.therapyId, action, schedule);
    loaded.value = true;
    enabled.value = saved.enabled;
    editing.value = false;
  } catch {
    error.value = "No pudimos actualizar el recordatorio. Vuelve a intentarlo.";
  } finally {
    busy.value = false;
  }
}

const load = () => request("status");
const save = () => request("save", { days: days.value, time: time.value });
const disable = () => request("disable");

function edit() {
  days.value = [...(saved.days || [])];
  time.value = saved.time || "";
  editing.value = true;
}

onMounted(load);
</script>
