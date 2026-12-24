<template>
  <v-card id="privacidad-terapia" class="pa-4 mb-4" variant="outlined" tag="section"
    aria-labelledby="therapy-diary-privacy-title">
    <h2 id="therapy-diary-privacy-title" ref="heading" tabindex="-1" class="text-h6 mb-2">Privacidad de esta terapia</h2>
    <v-progress-linear v-if="loading" indeterminate aria-label="Cargando privacidad" />
    <v-alert v-if="error" type="error" variant="tonal" class="my-2">{{ error }}</v-alert>
    <v-btn v-if="!loading && error" variant="text" @click="load">Volver a cargar</v-btn>
    <template v-if="preference && !error">
      <p class="mb-3" role="status">
        {{ preference.shared ? "Tu psicólogo puede consultar el diario emocional de esta terapia." :
          "Tu psicólogo no puede consultar el diario emocional de esta terapia, incluidas las entradas anteriores." }}
      </p>
      <v-btn variant="tonal" color="secondary" :disabled="saving" @click="confirm = true">
        {{ preference.shared ? "Dejar de compartir el diario" : "Compartir el diario" }}
      </v-btn>
    </template>
    <div v-if="previousTherapyId" class="mt-4">
      <v-btn variant="text"
        :to="{ name: 'historial', query: { therapyId: previousTherapyId, contextMode: 'patient' } }">
        Consultar mi historial anterior
      </v-btn>
      <p class="text-body-2">Este enlace es personal. Solo tú puedes usarlo desde esta terapia.</p>
    </div>
    <v-dialog v-model="confirm" max-width="520" :persistent="saving">
      <v-card v-if="preference" :title="preference.shared ? '¿Dejar de compartir el diario?' : '¿Compartir el diario?'">
        <v-card-text>
          {{ preference.shared ?
            "Tu psicólogo perderá el acceso a todas las entradas de esta terapia. Conservas tu diario. La terapia, las citas y las notas del profesional se conservan. Es posible que tu psicólogo ya haya visto algunas entradas." :
            "Autorizas a tu psicólogo a consultar las entradas anteriores y futuras del diario de esta terapia." }}
        </v-card-text>
        <v-card-actions class="flex-wrap">
          <v-btn :disabled="saving" @click="confirm = false">Volver</v-btn>
          <v-btn color="secondary" :loading="saving" @click="save">
            {{ preference.shared ? "Confirmar retiro de acceso" : "Autorizar acceso al diario" }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-card>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { getPrivacy17ContinuityLink, manageTherapyDiarySharing } from "@/services/therapyDiaryPrivacyService";

const props = defineProps({
  therapyId: { type: String, required: true },
  focusOnMount: Boolean,
});
const heading = ref(null);
const preference = ref(null);
const previousTherapyId = ref("");
const loading = ref(false);
const saving = ref(false);
const confirm = ref(false);
const error = ref("");
let alive = true;

onBeforeUnmount(() => { alive = false; });
onMounted(() => {
  if (props.focusOnMount) heading.value?.focus();
  load();
  getPrivacy17ContinuityLink(props.therapyId).then((link) => {
    if (alive) previousTherapyId.value = link.previousTherapyId;
  }).catch(() => {});
});

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const status = await manageTherapyDiarySharing(props.therapyId, "status");
    if (alive) preference.value = status;
  } catch {
    if (alive) error.value = "No pudimos consultar cómo se comparte tu diario.";
  } finally {
    if (alive) loading.value = false;
  }
}

async function save() {
  if (!preference.value || saving.value) return;
  saving.value = true;
  const { shared, revision } = preference.value;
  try {
    const status = await manageTherapyDiarySharing(props.therapyId, shared ? "withdraw" : "share", {
      revision,
      ...(shared ? {} : { confirmShare: true }),
    });
    if (alive) preference.value = status;
  } catch {
    if (alive) error.value = "No pudimos confirmar el cambio. Vuelve a cargar la configuración.";
  } finally {
    if (alive) {
      saving.value = false;
      confirm.value = false;
    }
  }
}
</script>
