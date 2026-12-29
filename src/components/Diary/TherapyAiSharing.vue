<template>
  <v-card class="pa-4 mb-4 card-backgoundcustom" variant="tonal" color="secondary">
    <h2 class="text-h6">{{ professional ? "Registros asistidos compartidos" : "Privacidad de registros asistidos" }}</h2>
    <p class="text-body-2 my-2">
      {{ professional
        ? "Aquí aparecen las fichas y conversaciones que el paciente eligió compartir en esta terapia."
        : "Cada ficha y conversación guardada empieza siendo privada. Tú decides qué puede consultar tu psicólogo. Estos permisos son por registro e independientes del uso de contexto IA y de las alertas." }}
    </p>
    <v-alert v-if="error" class="my-2" type="warning" variant="tonal" density="compact" role="alert">
      {{ error }}
    </v-alert>
    <p v-if="loading" class="text-body-2" role="status">Consultando registros…</p>
    <p v-else-if="!records.length && !cursor && !listError" class="text-body-2">
      {{ professional ? "No hay registros asistidos compartidos." : "Todavía no tienes registros asistidos guardados en esta terapia." }}
    </p>
    <ul v-if="records.length" class="record-list">
      <li v-for="row in records" :key="row.recordId" class="py-3">
        <div class="text-body-2 font-weight-medium">Registro del {{ date.format(row.confirmedAtMs) }}</div>
        <p v-if="!professional" class="text-body-2 mb-1">
          Ficha {{ row.summary ? "compartida" : "privada" }} · Conversación {{ row.conversation ? "compartida" : "privada" }}
        </p>
        <div class="d-flex flex-wrap ga-2">
          <v-btn v-if="!professional" size="small" variant="outlined"
            :disabled="busy || Boolean(editing)" @click="edit(row)">Editar permisos</v-btn>
          <template v-else>
            <v-btn v-if="row.summary" size="small" variant="outlined"
              :aria-expanded="isOpen(row, 'summary')" @click="open(row, 'summary')">Ver ficha compartida</v-btn>
            <v-btn v-if="row.conversation" size="small" variant="outlined"
              :aria-expanded="isOpen(row, 'conversation')" @click="open(row, 'conversation')">Ver conversación compartida</v-btn>
          </template>
        </div>
        <section v-if="selection?.recordId === row.recordId" class="shared-resource mt-3 rounded pa-3"
          :aria-label="selection.resource === 'summary' ? 'Ficha compartida' : 'Conversación compartida'">
          <v-btn size="small" variant="text" @click="closeReader">Cerrar lectura</v-btn>
          <p v-if="!content" role="status" class="text-body-2 mb-0">Comprobando acceso…</p>
          <template v-else-if="content.resource === 'summary'">
            <template v-if="Array.isArray(content.emotions)">
              <div v-for="(emotion, index) in content.emotions" :key="index" class="text-body-2 font-weight-medium">{{ emotion.mood }} · {{ emotion.intensity }}/10</div>
            </template>
            <div v-else class="text-body-2 font-weight-medium">{{ content.emotion }} · {{ content.intensity }}/10</div>
            <p v-if="content.notes" class="shared-text text-body-2 mb-0">{{ content.notes }}</p>
          </template>
          <div v-else v-for="(turn, index) in content.turns" :key="index" class="text-body-2 mt-2">
            <p class="shared-text"><strong>Paciente</strong> {{ turn.text }}</p>
            <p class="shared-text mb-0"><strong>Asistente de prueba</strong> {{ turn.answer }}</p>
          </div>
        </section>
      </li>
    </ul>
    <div class="d-flex flex-wrap ga-2 mt-2">
      <v-btn v-if="cursor" size="small" variant="text" :disabled="loading" @click="load(true)">Ver más registros</v-btn>
      <v-btn v-if="professional || listError" size="small" variant="text" :disabled="loading"
        @click="refresh">Actualizar registros</v-btn>
    </div>
    <p v-if="notice" role="status" class="text-body-2 mt-2 mb-0">{{ notice }}</p>

    <v-dialog :model-value="Boolean(editing)" :persistent="busy || Boolean(pending)"
      max-width="480" aria-labelledby="share-qa-title" @update:model-value="onDialog">
      <v-card v-if="editing" class="pa-4">
        <h3 id="share-qa-title" class="text-h6">Permisos de este registro</h3>
        <p v-if="!baseline && !dialogError" role="status" class="text-body-2">Consultando permisos…</p>
        <v-alert v-if="dialogError" class="my-2" type="warning" variant="tonal" density="compact" role="alert">
          {{ dialogError }}
        </v-alert>
        <template v-if="baseline">
          <p v-if="!baseline.eligible" class="text-body-2 my-2">
            Este registro está privado. Para compartirlo, deben seguir vigentes el permiso general del diario y la autorización de este registro.
          </p>
          <p v-else class="text-body-2 my-2">Elige qué puede leer tu psicólogo. Puedes retirar cada permiso aquí.</p>
          <p class="text-body-2">La ficha incluye las notas que escribiste en ella; no incluye notas privadas del profesional.</p>
          <v-checkbox v-model="summary" label="Compartir ficha emocional" hide-details
            :disabled="busy || Boolean(pending) || !baseline.eligible" />
          <v-checkbox v-model="conversation" label="Compartir conversación completa" hide-details
            :disabled="busy || Boolean(pending) || !baseline.eligible" />
        </template>
        <v-card-actions class="px-0 flex-wrap ga-2">
          <v-btn :disabled="busy" @click="closeEdit">{{ pending ? "Consultar estado después" : "Cancelar" }}</v-btn>
          <v-btn v-if="pending" :loading="busy" variant="flat" color="secondary"
            @click="save">Reintentar cambios de privacidad</v-btn>
          <v-btn v-else-if="!baseline && dialogError" :loading="busy" variant="outlined"
            @click="edit(editing)">Consultar permisos</v-btn>
          <v-btn v-else :disabled="!changed || busy" variant="flat" color="secondary"
            @click="save">Confirmar cambios de privacidad</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </v-card>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { aiSharingChannel, manageAiShare28, notifyAiSharingChange } from "@/services/therapyDiaryPrivacyService";
import { createOperationId } from "@/services/citaService";

const props = defineProps({
  therapyId: { type: String, required: true },
  professional: Boolean,
  refreshKey: { type: Number, default: 0 },
});
const records = ref([]);
const cursor = ref(null);
const loading = ref(false);
const listError = ref(false);
const error = ref("");
const notice = ref("");
const editing = ref(null);
const baseline = ref(null);
const summary = ref(false);
const conversation = ref(false);
const pending = ref(null);
const dialogError = ref("");
const busy = ref(false);
const selection = ref(null);
const content = ref(null);
const date = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium", timeStyle: "short", timeZone: "America/Lima",
});
const changed = computed(() => baseline.value?.eligible &&
  (summary.value !== baseline.value.summary || conversation.value !== baseline.value.conversation));
const mode = props.professional ? "psychologist" : "patient";
let mounted = true;
let listVersion = 0;
let reader = 0;
let pollTimer;
let leaseTimer;
let channel;
const permissionLeaseMs = 3500;
const permissionPollMs = 2500;

function request(action, options) {
  return manageAiShare28(props.therapyId, action, options);
}

async function load(append = false) {
  const version = ++listVersion;
  loading.value = true;
  listError.value = false;
  if (!append) {
    records.value = [];
    cursor.value = null;
  }
  try {
    const result = await request("list", { mode, ...(append && cursor.value ? { cursor: cursor.value } : {}) });
    if (!mounted || listVersion !== version) return;
    records.value = [...records.value, ...result.records.filter(row =>
      !records.value.some(previous => previous.recordId === row.recordId))];
    cursor.value = result.nextCursor;
  } catch {
    if (mounted && listVersion === version) {
      listError.value = true;
      error.value = "No pudimos consultar los registros de esta terapia.";
    }
  } finally {
    if (mounted && listVersion === version) loading.value = false;
  }
}

function refresh() {
  closeReader();
  error.value = notice.value = "";
  return load();
}

async function edit(row) {
  editing.value = row;
  baseline.value = null;
  dialogError.value = "";
  busy.value = true;
  try {
    baseline.value = await request("status", { recordId: row.recordId });
    summary.value = baseline.value.summary;
    conversation.value = baseline.value.conversation;
  } catch {
    dialogError.value = "No pudimos consultar los permisos de este registro.";
  } finally {
    busy.value = false;
  }
}

function closeEdit() {
  const uncertain = Boolean(pending.value);
  editing.value = baseline.value = pending.value = null;
  if (uncertain) load();
}

function onDialog(value) {
  if (!value && !busy.value && !pending.value) closeEdit();
}

async function save() {
  if (busy.value || (!pending.value && !changed.value)) return;
  busy.value = true;
  notice.value = dialogError.value = "";
  const row = editing.value;
  pending.value ??= {
    recordId: row.recordId,
    revision: baseline.value.revision,
    authorityVersion: baseline.value.authorityVersion,
    summary: summary.value,
    conversation: conversation.value,
    confirm: true,
    operationId: createOperationId("ai_share"),
  };
  try {
    const requested = pending.value;
    const state = await request("set", requested);
    notifyAiSharingChange();
    if (!mounted) return;
    if (state.summary === requested.summary && state.conversation === requested.conversation) {
      notice.value = "Permisos actualizados.";
      pending.value = null;
      closeEdit();
      await load();
    } else {
      pending.value = null;
      await edit(row);
      dialogError.value = "La autorización cambió. Revisa los permisos vigentes.";
    }
  } catch (failure) {
    if (!mounted) return;
    if (["functions/aborted", "functions/permission-denied"].includes(failure?.code)) {
      pending.value = null;
      await edit(row);
      dialogError.value = "La autorización cambió. Revisa los permisos vigentes.";
    } else {
      dialogError.value = "No pudimos confirmar el cambio. Puedes reintentar la misma solicitud.";
    }
  } finally {
    busy.value = false;
  }
}

function closeReader() {
  reader++;
  clearTimeout(pollTimer);
  clearTimeout(leaseTimer);
  selection.value = content.value = null;
}

function isOpen(row, resource) {
  return selection.value?.recordId === row.recordId && selection.value?.resource === resource;
}

function sameGrant(first, latest, resource) {
  return latest[resource] && first.revision === latest.revision &&
    first.authorityVersion === latest.authorityVersion;
}

function readerFailed(version) {
  if (!mounted || version !== reader) return;
  closeReader();
  error.value = "El acceso cambió o no pudimos verificarlo. Actualizamos los registros compartidos.";
  load();
}

// Text stays in memory under a short permission lease. A stalled check also hides it.
function watchAccess(version, before, recordId, resource, startedAt) {
  const age = performance.now() - startedAt;
  if (age >= permissionLeaseMs) return readerFailed(version);
  leaseTimer = setTimeout(() => readerFailed(version), permissionLeaseMs - age);
  pollTimer = setTimeout(async () => {
    try {
      const started = performance.now();
      const latest = await request("check", { recordId });
      if (version !== reader) return;
      if (!sameGrant(before, latest, resource)) return readerFailed(version);
      clearTimeout(leaseTimer);
      watchAccess(version, latest, recordId, resource, started);
    } catch {
      readerFailed(version);
    }
  }, Math.max(0, permissionPollMs - age));
}

async function open(row, resource) {
  if (isOpen(row, resource)) return closeReader();
  closeReader();
  error.value = "";
  const { recordId } = row;
  const version = reader;
  selection.value = { recordId, resource };
  try {
    const before = await request("check", { recordId });
    if (version !== reader) return;
    if (!before[resource]) return readerFailed(version);
    const result = await request("read", { recordId, resource });
    if (version !== reader) return;
    const started = performance.now();
    const latest = await request("check", { recordId });
    if (version !== reader || document.hidden) return;
    if (!sameGrant(before, latest, resource) ||
        performance.now() - started >= permissionLeaseMs) return readerFailed(version);
    content.value = result;
    watchAccess(version, latest, recordId, resource, started);
  } catch {
    readerFailed(version);
  }
}

function visibilityChanged() {
  if (document.hidden) {
    closeReader();
  } else if (props.professional) {
    refresh();
  }
}

onMounted(() => {
  load();
  if (!props.professional) return;
  channel = aiSharingChannel();
  channel?.addEventListener("message", refresh);
  document.addEventListener("visibilitychange", visibilityChanged);
  window.addEventListener("pagehide", closeReader);
});
onBeforeUnmount(() => {
  mounted = false;
  closeReader();
  channel?.close();
  document.removeEventListener("visibilitychange", visibilityChanged);
  window.removeEventListener("pagehide", closeReader);
});
watch(() => props.refreshKey, () => load());
</script>

<style scoped>
.record-list {
  list-style: none;
  padding: 0;
}
.record-list li + li {
  border-top: thin solid rgba(var(--v-theme-on-surface), 0.18);
}
.shared-resource {
  background-color: rgb(var(--v-theme-surface));
}
.shared-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
