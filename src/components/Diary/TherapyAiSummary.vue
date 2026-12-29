<template>
  <section aria-labelledby="ai-summary-title" class="mt-4 pt-4 ai-summary">
    <h4 id="ai-summary-title" ref="heading" class="text-h6" tabindex="-1">Ficha emocional</h4>
    <p class="text-body-2 mt-1 mb-3">
      Revisa cómo quieres dejar registrada la emoción. La ficha y la conversación completa se guardarán
      por separado y seguirán siendo privadas. Sus permisos de compartir se gestionarán por separado.
    </p>
    <v-alert v-if="notice" type="info" variant="tonal" density="compact" class="mb-3" role="status">
      {{ notice }}
    </v-alert>
    <p v-if="busy" class="text-body-2" role="status">{{ busy }}</p>

    <form v-if="preview && !busy && !retry" @submit.prevent="showDialog('save')">
      <template v-if="multi">
        <v-row v-for="(item, index) in form.emotions" :key="index" dense>
          <v-col cols="12" sm="7"><v-text-field v-model="item.mood" :label="`Emoción ${index + 1}`" maxlength="80" variant="outlined" /></v-col>
          <v-col cols="9" sm="3"><v-text-field v-model="item.intensity" :label="`Intensidad ${index + 1} (1 a 10)`" type="number" min="1" max="10" step="1" variant="outlined" /></v-col>
          <v-col cols="3" sm="2"><v-btn type="button" :aria-label="`Quitar emoción ${index + 1}`" @click="form.emotions.splice(index, 1)">Quitar</v-btn></v-col>
        </v-row>
        <v-btn type="button" variant="tonal" :disabled="form.emotions.length >= 12" @click="form.emotions.push({mood: '', intensity: null})">Añadir emoción</v-btn>
        <p class="text-body-2">{{ form.emotions.length }} de 12 emociones. Evita duplicados.</p>
      </template>
      <v-row v-else dense>
        <v-col cols="12" sm="8">
          <v-text-field v-model="form.emotion" label="Emoción" maxlength="80"
            variant="outlined" required />
        </v-col>
        <v-col cols="12" sm="4">
          <v-text-field v-model="form.intensity" label="Intensidad (1 a 10)"
            type="number" min="1" max="10" step="1" variant="outlined" required />
        </v-col>
      </v-row>
      <v-textarea v-model="form.notes" label="Notas de la ficha (opcional)" rows="3" auto-grow
        maxlength="1200" variant="outlined" />
      <v-btn v-if="recovered" variant="tonal" color="secondary" type="button" class="mb-3"
        @click="restoreEdits">Recuperar mis cambios</v-btn>
      <div class="d-flex flex-wrap ga-2">
        <v-btn type="submit" color="secondary" variant="flat" :disabled="!valid">Revisar y guardar ficha</v-btn>
        <v-btn type="button" variant="text" @click="showDialog('discard')">Descartar ficha</v-btn>
        <v-btn type="button" variant="text" @click="back">Volver a la conversación</v-btn>
      </div>
    </form>
    <div v-else-if="!busy" class="d-flex flex-wrap ga-2">
      <v-btn v-if="retry" variant="flat" color="secondary" @click="perform(retry)">Reintentar último cambio</v-btn>
      <v-btn v-else variant="tonal" color="secondary" @click="refresh()">Reintentar cargar ficha</v-btn>
      <v-btn variant="text" @click="back">Volver a la conversación</v-btn>
    </div>

    <v-dialog v-model="dialogVisible" max-width="480" aria-labelledby="ai-summary-confirm">
      <v-card class="pa-4">
        <h4 id="ai-summary-confirm" class="text-h6">{{ dialogCopy.title }}</h4>
        <p class="text-body-2 mt-2 mb-2">{{ dialogCopy.body }}</p>
        <dl v-if="dialog === 'save'" class="text-body-2 mb-2">
          <dt class="font-weight-bold">Emoción e intensidad</dt>
          <template v-if="multi"><dd v-for="(item, index) in normalized.emotions" :key="index">{{ item.mood }} · {{ item.intensity }}/10</dd></template>
          <dd v-else>{{ normalized.emotion }} · {{ normalized.intensity }}/10</dd>
          <template v-if="normalized.notes">
            <dt class="font-weight-bold mt-2">Notas de la ficha</dt>
            <dd class="ai-summary__notes">{{ normalized.notes }}</dd>
          </template>
        </dl>
        <v-card-actions class="px-0 flex-wrap">
          <v-btn variant="text" @click="dialogVisible = false">Cancelar</v-btn>
          <v-btn :color="dialog === 'discard' ? 'error' : 'secondary'" variant="flat"
            @click="confirmDialog">{{ dialogCopy.button }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { createOperationId } from "@/services/citaService";
import { manageAiSummary28 } from "@/services/therapyDiaryPrivacyService";

const props = defineProps({
  therapyId: { type: String, required: true },
  draftId: { type: String, required: true },
  draftVersion: { type: Number, required: true },
});
const emit = defineEmits(["back", "saved", "permission-changed", "unavailable"]);
const heading = ref(null);
const preview = ref(null);
const form = ref({ emotion: "", intensity: null, notes: "" });
const recovered = ref(null);
const busy = ref("");
const notice = ref("");
const retry = shallowRef(null);
const dialog = ref("");
const dialogVisible = ref(false);
let scope = 0;
let pollTimer;

const multi = computed(() => Array.isArray(preview.value?.emotions));
const normalized = computed(() => multi.value ? {
  emotions: (form.value.emotions || []).map((item) => ({mood: item.mood.trim(), intensity: item.intensity === "" || item.intensity == null ? null : Number(item.intensity)})),
  notes: form.value.notes.trim(),
} : ({
  emotion: form.value.emotion.trim(),
  intensity: form.value.intensity === "" || form.value.intensity == null ? null : Number(form.value.intensity),
  notes: form.value.notes.trim(),
}));
const valid = computed(() => multi.value ? normalized.value.emotions.length > 0 && normalized.value.emotions.length <= 12 &&
  normalized.value.emotions.every((item) => item.mood.length > 0 && item.mood.length <= 80 && Number.isInteger(item.intensity) && item.intensity >= 1 && item.intensity <= 10) &&
  new Set(normalized.value.emotions.map((item) => item.mood.toLowerCase())).size === normalized.value.emotions.length : normalized.value.emotion.length > 0 &&
  Number.isInteger(normalized.value.intensity) && normalized.value.intensity >= 1 && normalized.value.intensity <= 10);
const dirty = computed(() => preview.value && !sameFields(normalized.value, preview.value));
const dialogCopy = computed(() => ({
  save: {
    title: "¿Guardar esta ficha?",
    body: "La ficha y la conversación completa se guardarán como registros privados de esta terapia.",
    button: "Confirmar guardado",
  },
  discard: {
    title: "¿Descartar la ficha?",
    body: "Se quitarán la ficha provisional y sus cambios. Podrás continuar la conversación.",
    button: "Confirmar descarte de ficha",
  },
  back: {
    title: "¿Volver a la conversación?",
    body: "Se perderán los cambios que todavía no se hayan guardado.",
    button: "Volver sin guardar cambios",
  },
})[dialog.value] || {});

function fields(row) {
  return Array.isArray(row.emotions) ? {emotions: row.emotions.map((item) => ({...item})), notes: row.notes} : { emotion: row.emotion, intensity: row.intensity, notes: row.notes };
}

function sameFields(a, b) {
  if (Array.isArray(a.emotions) || Array.isArray(b.emotions)) {
    return JSON.stringify(a.emotions) === JSON.stringify(b.emotions) && a.notes === b.notes;
  }
  return a.emotion === b.emotion && a.intensity === b.intensity && a.notes === b.notes;
}

function sameVersion(a, b) {
  return a?.previewId === b.previewId && a?.revision === b.revision;
}

function call(action, options = {}) {
  return manageAiSummary28(props.therapyId, action, {
    draftId: props.draftId, draftVersion: props.draftVersion, ...options,
  });
}

function keys(row) {
  return { previewId: row.previewId, revision: row.revision };
}

function scrub() {
  preview.value = recovered.value = retry.value = null;
  form.value = { emotion: "", intensity: null, notes: "" };
}

function unavailable(error) {
  if (["functions/permission-denied", "functions/unauthenticated"].includes(error?.code)) {
    scrub();
    emit("permission-changed");
    return true;
  }
  if (["functions/failed-precondition", "functions/not-found"].includes(error?.code)) {
    scrub();
    emit("unavailable");
    return true;
  }
  return false;
}

async function refresh({ recover = null, conflict = false } = {}) {
  if (busy.value) return;
  const token = ++scope;
  const previous = preview.value;
  const typed = dirty.value ? { ...normalized.value } : null;
  const changes = recover || typed || recovered.value;
  busy.value = "Comprobando la ficha…";
  notice.value = "";
  try {
    const current = await call("prepare");
    if (token !== scope) return;
    const unchanged = sameVersion(previous, current) && !conflict;
    preview.value = current;
    form.value = unchanged && typed ? typed : fields(current);
    recovered.value = changes && !sameFields(changes, form.value) ? changes : null;
    if (previous && !unchanged) notice.value = "La ficha cambió. Revisa la versión actual antes de guardarla.";
  } catch (error) {
    if (token !== scope || unavailable(error)) return;
    scrub();
    if (error?.code === "functions/aborted") {
      notice.value = "La ficha ya no está disponible. Vuelve a la conversación para actualizar el borrador.";
    } else {
      recovered.value = changes;
      notice.value = "No pudimos cargar la ficha. Inténtalo de nuevo.";
    }
  } finally {
    if (token === scope) busy.value = "";
  }
}

function restoreEdits() {
  form.value = recovered.value;
  recovered.value = null;
}

function showDialog(action) {
  if (busy.value || !preview.value) return;
  dialog.value = action;
  dialogVisible.value = true;
}

function back() {
  if (dirty.value || recovered.value || retry.value) {
    dialog.value = "back";
    dialogVisible.value = true;
  } else emit("back");
}

function confirmDialog() {
  if (busy.value) return;
  const action = dialog.value;
  dialogVisible.value = false;
  if (action === "back") {
    scrub();
    emit("back");
    return;
  }
  const attempt = { action, base: preview.value, content: { ...normalized.value },
    hasEdits: dirty.value,
    editId: createOperationId("summary-edit"), confirmId: createOperationId("summary-save") };
  perform(attempt);
}

async function perform(attempt) {
  if (busy.value) return;
  const token = ++scope;
  busy.value = attempt.action === "discard" ? "Descartando ficha…" : "Guardando ficha…";
  notice.value = "";
  retry.value = null;
  let conflict = false;
  try {
    if (attempt.action === "discard") {
      await call("discard", keys(attempt.base));
      if (token === scope) emit("back", true);
      return;
    }
    if (!attempt.reviewed && !sameFields(attempt.content, attempt.base)) {
      const edited = await call("edit", {
        ...keys(attempt.base), ...attempt.content, operationId: attempt.editId,
      });
      if (token !== scope) return;
      if (edited.previewId !== attempt.base.previewId ||
          edited.revision !== attempt.base.revision + 1 || !sameFields(edited, attempt.content)) {
        conflict = true;
        return;
      }
      attempt.reviewed = edited;
    }
    const receipt = await call("confirm", {
      ...keys(attempt.reviewed || attempt.base), operationId: attempt.confirmId, confirm: true,
    });
    if (token !== scope) return;
    if (receipt.state !== "saved") throw new Error("Missing save receipt.");
    emit("saved");
  } catch (error) {
    if (token !== scope || unavailable(error)) return;
    if (["functions/aborted", "functions/already-exists"].includes(error?.code)) {
      conflict = true;
    } else if (error?.code === "functions/resource-exhausted") {
      notice.value = "La ficha de prueba ya no admite más correcciones.";
    } else {
      retry.value = attempt;
      notice.value = "No pudimos comprobar el cambio. Puedes reintentar la misma operación.";
    }
  } finally {
    if (token === scope) {
      busy.value = "";
      if (conflict) await refresh({ recover: attempt.hasEdits ? attempt.content : null, conflict: true });
    }
  }
}

onMounted(() => {
  heading.value?.focus();
  refresh();
  pollTimer = window.setInterval(() => {
    if (!dialogVisible.value && !retry.value && document.visibilityState === "visible") refresh();
  }, 30_000);
});

onBeforeUnmount(() => {
  ++scope;
  clearInterval(pollTimer);
  scrub();
});
</script>

<style scoped>
.ai-summary { border-top: 1px solid rgb(var(--v-theme-secondary) / .2); }
.ai-summary__notes { overflow-wrap: anywhere; white-space: pre-wrap; }
</style>
