<template>
  <v-card v-if="visible" tag="section" variant="outlined" class="pa-4 mb-4">
    <h2 class="text-h6 mb-3">Antecedentes de otra terapia</h2>
    <v-alert v-if="error" type="error">{{ error }}</v-alert>
    <template v-if="mode === 'patient'">
      <p class="mb-3">Elige qué antecedentes podrá consultar este profesional. Puedes retirar el acceso en cualquier momento.</p>
      <v-select v-model="origin" :items="origins" item-title="name" item-value="id" label="Terapia anterior"
        :disabled="working" @update:model-value="loadOrigin" />
      <v-checkbox v-for="[key, label] in Object.entries(labels)" :key="key"
        v-model="sections" :value="key" :label="label" :disabled="working || !origin" hide-details />
      <section v-if="granular && origin && sections.includes('diary')" aria-label="Fichas del diario">
        <p v-if="entriesLoading">Cargando fichas…</p>
        <p v-else-if="!entries.length">No hay fichas disponibles en esta página; las archivadas no se muestran.</p>
        <v-checkbox v-for="item in entries" :key="item.id" v-model="selectedEntries" :value="item.id"
          :label="entryLabel(item)" :disabled="working || (selectedEntries.length >= 50 && !selectedEntries.includes(item.id))" hide-details />
        <p>{{ selectedEntries.length }} de 50 fichas seleccionadas.</p>
        <v-btn v-if="pageCursors.length" :disabled="entriesLoading" @click="previousPage">Anterior</v-btn>
        <v-btn v-if="nextCursor" :disabled="entriesLoading" @click="nextPage">Siguiente</v-btn>
      </section>
      <section v-if="granularGoals && origin && sections.includes('goals')" aria-label="Metas disponibles">
        <p v-if="goalsLoading">Cargando metas…</p>
        <p v-else-if="!goals.length">No hay metas disponibles en esta página.</p>
        <v-checkbox v-for="item in goals" :key="item.id" :model-value="goalSelected(item.id)"
          :label="item.title" :disabled="working || (selectedGoals.length >= 50 && !goalSelected(item.id))"
          hide-details @update:model-value="toggleGoal(item, $event)" />
        <p>{{ selectedGoals.length }} de 50 metas seleccionadas.</p>
        <v-btn v-if="goalCursors.length" :disabled="goalsLoading" @click="previousGoals">Anterior</v-btn>
        <v-btn v-if="nextGoalCursor" :disabled="goalsLoading" @click="nextGoals">Siguiente</v-btn>
      </section>
      <section v-if="granularSummaries && origin && sections.includes('summaries')" aria-label="Resúmenes disponibles">
        <p v-if="summariesLoading">Cargando resúmenes…</p>
        <p v-else-if="!summaries.length">No hay resúmenes disponibles en esta página.</p>
        <v-checkbox v-for="item in summaries" :key="item.id" :model-value="summarySelected(item.id)"
          :label="item.summary" :disabled="working || (selectedSummaries.length >= 50 && !summarySelected(item.id))"
          hide-details @update:model-value="toggleSummary(item, $event)" />
        <p>{{ selectedSummaries.length }} de 50 resúmenes seleccionados.</p>
        <v-btn v-if="summaryCursors.length" :disabled="summariesLoading" @click="previousSummaries">Anterior</v-btn>
        <v-btn v-if="nextSummaryCursor" :disabled="summariesLoading" @click="nextSummaries">Siguiente</v-btn>
      </section>
      <p class="text-body-2 mt-3">Documentos del paciente: categoría no disponible. La aplicación aún no puede comprobar su titularidad y autorización para compartirlos.</p>
      <div class="d-flex flex-wrap ga-2 mt-3">
        <v-btn variant="tonal" :disabled="!origin || entriesLoading || goalsLoading || summariesLoading" :loading="working" @click="confirm = true">Revisar permiso</v-btn>
        <v-btn v-if="saved.length" variant="text" :disabled="working" @click="revoke">Retirar acceso</v-btn>
      </div>
      <p v-if="notice" role="status" class="mt-2">{{ notice }}</p>
      <v-dialog v-model="confirm" max-width="480" :persistent="working">
        <v-card title="¿Guardar estos permisos?">
          <v-card-text>{{ sections.length ? sections.map((section) => labels[section]).join(", ") + (granular && sections.includes("diary") ? ` · ${selectedEntries.length} fichas` : "") + (granularGoals && sections.includes("goals") ? ` · ${selectedGoals.length} metas` : "") + (granularSummaries && sections.includes("summaries") ? ` · ${selectedSummaries.length} resúmenes` : "") : "Se guardará el vínculo personal sin compartir antecedentes." }}</v-card-text>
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
const granularGoals = ref(false);
const goals = ref([]);
const selectedGoals = ref([]);
const goalsLoading = ref(false);
const nextGoalCursor = ref(null);
const goalCursors = ref([]);
const currentGoalCursor = ref(null);
let goalsGeneration = 0;
const goalSelected = (id) => selectedGoals.value.some((goal) => goal.id === id);
function toggleGoal(item, checked) {
  selectedGoals.value = selectedGoals.value.filter((goal) => goal.id !== item.id);
  if (checked) selectedGoals.value.push({ id: item.id, version: item.version });
}
const granularSummaries = ref(false);
const summaries = ref([]);
const selectedSummaries = ref([]);
const summariesLoading = ref(false);
const nextSummaryCursor = ref(null);
const summaryCursors = ref([]);
const currentSummaryCursor = ref(null);
let summariesGeneration = 0;
const summarySelected = (id) => selectedSummaries.value.some((goal) => goal.id === id);
function toggleSummary(item, checked) {
  selectedSummaries.value = selectedSummaries.value.filter((goal) => goal.id !== item.id);
  if (checked) selectedSummaries.value.push({ id: item.id, version: item.version });
}
async function loadOrigin(value) {
  selectedGoals.value = []; goalCursors.value = []; currentGoalCursor.value = null;
  selectedSummaries.value = []; summaryCursors.value = []; currentSummaryCursor.value = null;
  await Promise.all([loadEntries(value), fetchGoals(value, null), fetchSummaries(value, null)]);
}
async function fetchGoals(value, cursor) {
  const generation = ++goalsGeneration;
  goals.value = []; nextGoalCursor.value = null;
  if (!granularGoals.value || !value) return;
  goalsLoading.value = true;
  try {
    const result = await call("goals", { previousTherapyId: value, ...(cursor ? { cursor } : {}) });
    if (generation !== goalsGeneration) return;
    if (result.cursorMissing) {
      selectedGoals.value = []; goalCursors.value = []; cursor = null;
      notice.value = "Una meta cambió. Volvimos a la primera página; vuelve a elegir las metas.";
    }
    goals.value = result.items; nextGoalCursor.value = result.nextCursor; currentGoalCursor.value = cursor;
  } catch {
    if (generation === goalsGeneration) {
      selectedGoals.value = []; goalCursors.value = []; currentGoalCursor.value = null;
      error.value = "No pudimos consultar las metas. Vuelve a elegir la terapia.";
    }
  } finally { if (generation === goalsGeneration) goalsLoading.value = false; }
}
async function nextGoals() {
  const next = nextGoalCursor.value; goalCursors.value.push(currentGoalCursor.value);
  await fetchGoals(origin.value, next);
}
async function previousGoals() {
  const cursor = goalCursors.value.pop(); await fetchGoals(origin.value, cursor);
}
async function fetchSummaries(value, cursor) {
  const generation = ++summariesGeneration;
  summaries.value = []; nextSummaryCursor.value = null;
  if (!granularSummaries.value || !value) return;
  summariesLoading.value = true;
  try {
    const result = await call("summaries", { previousTherapyId: value, ...(cursor ? { cursor } : {}) });
    if (generation !== summariesGeneration) return;
    if (result.cursorMissing) {
      selectedSummaries.value = []; summaryCursors.value = []; cursor = null;
      notice.value = "Un resumen cambió. Volvimos a la primera página; vuelve a elegir los resúmenes.";
    }
    summaries.value = result.items; nextSummaryCursor.value = result.nextCursor; currentSummaryCursor.value = cursor;
  } catch {
    if (generation === summariesGeneration) {
      selectedSummaries.value = []; summaryCursors.value = []; currentSummaryCursor.value = null;
      error.value = "No pudimos consultar los resúmenes. Vuelve a elegir la terapia.";
    }
  } finally { if (generation === summariesGeneration) summariesLoading.value = false; }
}
async function nextSummaries() {
  const next = nextSummaryCursor.value; summaryCursors.value.push(currentSummaryCursor.value);
  await fetchSummaries(origin.value, next);
}
async function previousSummaries() {
  const cursor = summaryCursors.value.pop(); await fetchSummaries(origin.value, cursor);
}
const entries = ref([]);
const selectedEntries = ref([]);
const entriesLoading = ref(false);
const nextCursor = ref(null);
const pageCursors = ref([]);
const currentCursor = ref(null);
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
      granularGoals.value = result.granularGoals === true;
      granularSummaries.value = result.granularSummaries === true;
      origins.value = result.options;
      origin.value = persistedOrigin.value = result.previousTherapyId;
      saved.value = result.sections;
      sections.value = result.sections.filter((section) => !(granular.value && section === "diary") && !(granularGoals.value && section === "goals") && !(granularSummaries.value && section === "summaries"));
      revision.value = result.revision;
      if (origin.value) await loadOrigin(origin.value);
    } else {
      shared.value = (await call("read")).sections;
    }
  } catch {
    error.value = "No pudimos consultar los permisos de continuidad.";
  }
});

async function loadEntries(value) {
  selectedEntries.value = []; pageCursors.value = []; currentCursor.value = null;
  return fetchPage(value, null);
}
async function fetchPage(value, cursor) {
  const generation = ++entriesGeneration;
  entries.value = []; nextCursor.value = null;
  if (!granular.value || !value) return;
  entriesLoading.value = true;
  try {
    const result = await call("entries", { previousTherapyId: value, ...(cursor ? { cursor } : {}) });
    if (generation !== entriesGeneration) return;
    if (result.cursorMissing) {
      selectedEntries.value = []; pageCursors.value = []; cursor = null;
      notice.value = "Una ficha cambió. Volvimos a la primera página; vuelve a elegir las fichas.";
    }
    entries.value = result.items; nextCursor.value = result.nextCursor; currentCursor.value = cursor;
  } catch {
    if (generation === entriesGeneration) {
      pageCursors.value = []; currentCursor.value = null;
      selectedEntries.value = [];
      error.value = "No pudimos consultar las fichas. Vuelve a elegir la terapia.";
    }
  } finally { if (generation === entriesGeneration) entriesLoading.value = false; }
}

async function nextPage() {
  const next = nextCursor.value;
  pageCursors.value.push(currentCursor.value);
  await fetchPage(origin.value, next);
}
async function previousPage() {
  const cursor = pageCursors.value.pop();
  await fetchPage(origin.value, cursor);
}

async function save(next, selectedOrigin) {
  working.value = true;
  try {
    const result = await call("save", {
      previousTherapyId: selectedOrigin, sections: next, revision: revision.value, confirm: true,
      ...(granular.value && next.includes("diary") ? { diaryEntryIds: selectedEntries.value } : {}),
      ...(granularGoals.value && next.includes("goals") ? { goalSelections: selectedGoals.value } : {}),
      ...(granularSummaries.value && next.includes("summaries") ? { summarySelections: selectedSummaries.value } : {}),
    });
    saved.value = result.sections;
    sections.value = [...result.sections];
    persistedOrigin.value = origin.value = result.previousTherapyId;
    revision.value = result.revision;
    if (!next.includes("diary")) selectedEntries.value = [];
    if (!next.includes("goals")) selectedGoals.value = [];
    if (!next.includes("summaries")) selectedSummaries.value = [];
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
