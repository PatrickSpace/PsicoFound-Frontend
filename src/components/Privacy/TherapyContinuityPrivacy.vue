<template>
  <v-card v-if="visible" tag="section" variant="outlined" class="pa-4 mb-4">
    <h2 class="text-h6 mb-3">Antecedentes de otra terapia</h2>
    <v-alert v-if="error" type="error">{{ error }}</v-alert>
    <template v-if="mode === 'patient'">
      <p class="mb-3">Elige qué antecedentes podrá consultar este profesional. Puedes retirar el acceso en cualquier momento.</p>
      <v-select v-model="origin" :items="origins" item-title="name" item-value="id" label="Terapia anterior"
        :disabled="working" @update:model-value="loadEntries" />
      <v-checkbox v-for="[key, label] in Object.entries(labels)" :key="key"
        v-model="sections" :value="key" :label="label" :disabled="working || !origin" hide-details />
      <section v-if="granular && origin && sections.includes('diary')" aria-label="Fichas del diario">
        <p v-if="entriesLoading">Cargando fichas…</p>
        <p v-else-if="!entries.length">No hay fichas disponibles; las archivadas no se muestran.</p>
        <v-checkbox v-for="item in entries" :key="item.id" v-model="selectedEntries" :value="item.id"
          :label="entryLabel(item)" :disabled="working" hide-details />
        <p>{{ selectedEntries.length }} fichas seleccionadas.</p>
        <p v-if="truncated">Se muestran las primeras 50 fichas disponibles.</p>
      </section>
      <p class="text-body-2 mt-3">Documentos del paciente: categoría no disponible. La aplicación aún no puede comprobar su titularidad y autorización para compartirlos.</p>
      <div class="d-flex flex-wrap ga-2 mt-3">
        <v-btn variant="tonal" :disabled="!origin" :loading="working" @click="confirm = true">Revisar permiso</v-btn>
        <v-btn v-if="saved.length" variant="text" :disabled="working" @click="revoke">Retirar acceso</v-btn>
      </div>
      <p v-if="notice" role="status" class="mt-2">{{ notice }}</p>
      <v-dialog v-model="confirm" max-width="480" :persistent="working">
        <v-card title="¿Guardar estos permisos?">
          <v-card-text>{{ sections.length ? sections.map((section) => labels[section]).join(", ") + (granular && sections.includes("diary") ? ` · ${selectedEntries.length} fichas` : "") : "Se guardará el vínculo personal sin compartir antecedentes." }}</v-card-text>
          <v-card-actions>
            <v-btn :disabled="working" @click="confirm = false">Volver</v-btn>
            <v-btn :loading="working" color="secondary" @click="save(sections, origin)">Confirmar permisos</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </template>
    <v-list v-else>
      <template v-for="(entries, key) in shared" :key="key">
        <h3 class="text-subtitle-2 pa-3">{{ labels[key] }}</h3>
        <v-list-item v-for="item in entries" :key="item.id" :title="item.title || item.mood || item.summary || entryLabel(item)"
          :subtitle="item.note || undefined" />
      </template>
    </v-list>
  </v-card>
</template>

<script setup>
import { computed, onMounted, ref } from "vue";
import { callFollowup } from "@/services/followupService";

const props = defineProps({
  therapyId: { type: String, required: true },
  mode: { type: String, required: true },
});
const labels = { diary: "Diario emocional", goals: "Títulos de metas", summaries: "Resúmenes compartidos de sesión" };
const granular = ref(false);
const entries = ref([]);
const selectedEntries = ref([]);
const entriesLoading = ref(false);
const truncated = ref(false);
let entriesGeneration = 0;
const entryLabel = (item) => [item.createdAtMs ? new Date(item.createdAtMs).toLocaleDateString("es-PE") : "Fecha no disponible", ...(item.emotions || []).map((e) => `${e.mood} (${e.intensity})`)].join(" · ");
const origins = ref([]);
const origin = ref("");
const persistedOrigin = ref("");
const sections = ref([]);
const saved = ref([]);
const shared = ref({});
const revision = ref(0);
const confirm = ref(false);
const working = ref(false);
const error = ref("");
const notice = ref("");
const visible = computed(() => error.value || origins.value.length || Object.keys(shared.value).length);
const call = (action, options = {}) => callFollowup("managePrivacy17Continuity", {
  therapyId: props.therapyId, action, ...options,
});

onMounted(async () => {
  try {
    if (props.mode === "patient") {
      const result = await call("status");
      granular.value = result.granularDiary === true;
      origins.value = result.options;
      origin.value = persistedOrigin.value = result.previousTherapyId;
      saved.value = result.sections;
      sections.value = granular.value ? result.sections.filter((section) => section !== "diary") : [...result.sections];
      revision.value = result.revision;
      if (granular.value && origin.value) await loadEntries(origin.value);
    } else {
      shared.value = (await call("read")).sections;
    }
  } catch {
    error.value = "No pudimos consultar los permisos de continuidad.";
  }
});

async function loadEntries(value, savedIds = []) {
  const generation = ++entriesGeneration;
  entries.value = []; selectedEntries.value = []; truncated.value = false;
  if (!granular.value || !value) return;
  entriesLoading.value = true;
  try {
    const result = await call("entries", { previousTherapyId: value });
    if (generation !== entriesGeneration) return;
    entries.value = result.items; truncated.value = result.truncated;
    selectedEntries.value = savedIds.filter((id) => result.items.some((item) => item.id === id));
  } catch {
    if (generation === entriesGeneration) error.value = "No pudimos consultar las fichas.";
  } finally { if (generation === entriesGeneration) entriesLoading.value = false; }
}

async function save(next, selectedOrigin) {
  working.value = true;
  try {
    const result = await call("save", {
      previousTherapyId: selectedOrigin, sections: next, revision: revision.value, confirm: true,
      ...(granular.value && next.includes("diary") ? { diaryEntryIds: selectedEntries.value } : {}),
    });
    saved.value = result.sections;
    sections.value = [...result.sections];
    persistedOrigin.value = origin.value = result.previousTherapyId;
    revision.value = result.revision;
    if (!next.includes("diary")) selectedEntries.value = [];
    notice.value = next.length ? "Permisos guardados." : "El nuevo profesional no tiene acceso al antecedente.";
    error.value = "";
  } catch {
    error.value = "No pudimos confirmar el cambio. Recarga para revisar los permisos vigentes.";
  } finally {
    confirm.value = false;
    working.value = false;
  }
}

function revoke() {
  return save([], persistedOrigin.value);
}
</script>
