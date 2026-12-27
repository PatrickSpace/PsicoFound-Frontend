<template>
  <LayoutDefault layout>
    <v-container class="emotional-view pa-0" data-care-guide="emotions" :data-care-guide-state="errorMessage ? 'error' : loading ? 'loading' : 'ready'">
      <div class="page-header">
        <div class="page-header__row">
          <div class="page-header__copy">
            <p class="page-header__eyebrow text-overline text-secondary mb-1">
              {{ isPsychologistMode ? 'Seguimiento de pacientes' : 'Seguimiento personal' }}
            </p>
            <h1 class="text-h4 font-weight-bold">Registro emocional</h1>
            <p class="text-body-1 text-medium-emphasis mt-2 mb-0">
              {{ isPsychologistMode ? 'Consulta los registros compartidos por tus pacientes.' : 'Observa cómo cambia tu estado emocional entre sesiones y registra lo que estás viviendo.' }}
            </p>
          </div>
          <div class="page-header__actions">
            <v-btn
              v-if="isPatientMode"
              color="secondary"
              variant="tonal"
              prepend-icon="mdi-plus"
              class="pf-btn-secondary"
              :disabled="loading || !activeTherapy"
              data-care-guide="add-emotion"
              @click="openCheckin()"
            >
              Agregar registro
            </v-btn>
          </div>
        </div>
        <v-divider class="page-header-divider" />
      </div>

      <v-alert
        v-if="errorMessage"
        class="mb-5"
        color="warning"
        variant="tonal"
        icon="mdi-alert-outline"
      >
        {{ errorMessage }}
      </v-alert>

      <TherapySelect v-if="therapyDiaryPrivacyQA && diaryTherapies.length"
        label="Diario de la terapia" :items="diaryOptions" :model-value="diaryTherapyId"
        class="mb-3" variant="outlined" @update:model-value="selectDiary" />
      <DiaryReminder v-if="diaryReminders28QA && manualDiaryQA && isPatientMode && activeTherapy && !loading && !errorMessage"
        :key="`${currentUser?.uid}-${activeTherapy.id}`" :therapy-id="activeTherapy.id" />
      <TherapyAiContext v-if="aiContext28QA && (isPatientMode || isPsychologistMode) && selectedDiary?.estado === 'activo' && !loading && !errorMessage"
        :key="`${currentUser?.uid}-${isPsychologistMode}-${selectedDiary.id}`" :therapy-id="selectedDiary.id"
        :professional="isPsychologistMode">
        <template v-if="aiDraft28QA && isPatientMode" #default="{ revision, reloadConsent }">
          <TherapyAiDraft :key="revision" :therapy-id="selectedDiary.id" @permission-changed="reloadConsent"
            @summary-saved="aiSharingRefresh++" />
        </template>
      </TherapyAiContext>
      <TherapyAiSharing v-if="aiShare28QA && (isPatientMode || isPsychologistMode) && selectedDiary?.estado === 'activo' && !loading && !errorMessage"
        :key="`${currentUser?.uid}-${isPsychologistMode}-${selectedDiary.id}`"
        :therapy-id="selectedDiary.id" :professional="isPsychologistMode"
        :refresh-key="aiSharingRefresh" />
      <TherapyLumisBalance v-if="lumisBalanceQA && !aiDraftBalance28QA && isPatientMode && activeTherapy"
        :key="activeTherapy.id" :therapy-id="activeTherapy.id" />
      <v-btn v-if="manualDiaryQA && isPatientMode && activeTherapy"
        variant="text" class="mb-4" :to="{
          name: 'terapiadetail', query: { id: activeTherapy.id, contextMode: 'patient' }, hash: '#privacidad-terapia'
        }">
        Revisar permiso para compartir
      </v-btn>
      <p v-if="manualDiaryQA && selectedDiary && !activeTherapy && isPatientMode"
        class="text-body-2 mb-4">Historial de esta terapia · solo lectura</p>
      <v-alert
        v-if="isPatientMode && !activeTherapy && !loading && (!manualDiaryQA || !selectedDiary)"
        class="mb-5"
        color="warning"
        variant="tonal"
        icon="mdi-information-outline"
      >
        {{ manualDiaryQA && diaryTherapies.length
          ? "Selecciona una terapia para abrir su diario."
          : "Cuando tengas una terapia activa podrás registrar estados emocionales asociados a tu proceso." }}
      </v-alert>

      <DiaryEvolutionPanel v-if="diaryEvolutionQA && selectedDiary && !loading && !errorMessage"
        :entries="periodEntries" :period="period" :professional="isPsychologistMode"
        :has-session="Boolean(sinceSession)"
        @change="period = $event" />
      <v-row v-if="!diaryEvolutionQA && (!manualDiaryQA || selectedDiary)" class="mb-4" align="stretch">
        <v-col cols="12" md="4" class="d-flex">
          <v-card
            class="pa-4 card-backgoundcustom flex-grow-1 emotional-stat-card"
            elevation="2"
            variant="text"
          >
            <div class="d-flex align-center justify-space-between ga-3">
              <div>
                <div class="text-body-2 text-medium-emphasis">Registros</div>
                <div class="text-h4 font-weight-bold mt-1">{{ activeEntries.length }}</div>
                <div class="text-caption text-medium-emphasis">
                  Estados emocionales
                </div>
              </div>
              <v-avatar color="secondary" variant="tonal" rounded="lg">
                <v-icon>mdi-note-text-outline</v-icon>
              </v-avatar>
            </div>
          </v-card>
        </v-col>

        <v-col cols="12" md="4" class="d-flex">
          <v-card
            class="pa-4 card-backgoundcustom flex-grow-1 emotional-stat-card"
            elevation="2"
            variant="text"
          >
            <div class="d-flex align-center justify-space-between ga-3">
              <div>
                <div class="text-body-2 text-medium-emphasis">Intensidad</div>
                <div class="text-h4 font-weight-bold mt-1">
                  {{ averageIntensity }}
                </div>
                <div class="text-caption text-medium-emphasis">
                  Promedio registrado
                </div>
              </div>
              <v-avatar color="warning" variant="tonal" rounded="lg">
                <v-icon>mdi-pulse</v-icon>
              </v-avatar>
            </div>
          </v-card>
        </v-col>

        <v-col cols="12" md="4" class="d-flex">
          <v-card
            class="pa-4 card-backgoundcustom flex-grow-1 emotional-stat-card"
            elevation="2"
            variant="text"
          >
            <div class="d-flex align-center justify-space-between ga-3">
              <div>
                <div class="text-body-2 text-medium-emphasis">Último estado</div>
                <div class="text-h5 font-weight-bold mt-1">{{ latestMood }}</div>
                <div class="text-caption text-medium-emphasis">
                  Registro reciente
                </div>
              </div>
              <v-avatar color="success" variant="tonal" rounded="lg">
                <v-icon>mdi-emoticon-outline</v-icon>
              </v-avatar>
            </div>
          </v-card>
        </v-col>
      </v-row>

      <v-card v-if="!manualDiaryQA || selectedDiary" class="pa-4 card-backgoundcustom" elevation="2" variant="text">
        <v-card-title
          class="d-flex align-center ga-2 text-h6 font-weight-bold px-0 pt-0"
        >
          <v-icon color="secondary" size="small">mdi-emoticon-outline</v-icon>
          Historial emocional
        </v-card-title>
        <v-card-text>
          <v-divider class="mb-4" />
          <v-btn v-if="manualDiaryQA && isPatientMode && archivedEntries.length" variant="text"
            :aria-pressed="showArchived" @click="showArchived = !showArchived">
            {{ showArchived ? "Ver registros activos" : "Ver archivados" }}
          </v-btn>

          <div v-if="loading" class="py-8 d-flex justify-center">
            <v-progress-circular indeterminate color="secondary" />
          </div>

          <v-empty-state
            v-else-if="visibleEntries.length === 0"
            headline="Aún no hay registros emocionales"
            text="Los registros ayudan a observar continuidad entre sesiones sin reemplazar la evaluación clínica."
            icon="mdi-emoticon-neutral-outline"
          />

          <v-list v-else class="bg-transparent" lines="three">
            <v-list-item
              v-for="checkin in visibleEntries"
              :key="checkin.displayKey"
              class="checkin-item mb-2"
            >
              <template #prepend>
                <v-avatar color="secondary" variant="tonal">
                  <v-icon>mdi-emoticon-outline</v-icon>
                </v-avatar>
              </template>
              <v-list-item-title>
                <span v-for="emotion in emotionsForEntry(checkin)" :key="emotion.mood" class="d-block">
                  {{ emotion.mood }} · intensidad {{ emotion.intensity }}/10
                </span>
              </v-list-item-title>
              <v-list-item-subtitle>
                <span v-if="checkin.energy != null">Energía {{ checkin.energy }}/10</span>
                <span v-if="checkin.energy != null && checkin.sleepQuality != null"> · </span>
                <span v-if="checkin.sleepQuality != null">Sueño {{ checkin.sleepQuality }}/10</span>
                <span v-if="isPsychologistMode && checkin.pacienteNombre">
                  · {{ checkin.pacienteNombre }}
                </span>
              </v-list-item-subtitle>
              <div v-if="diaryEvolutionQA" class="text-caption mt-1">
                {{ formatTherapyDate(checkin.createdAt) }}
                <span v-if="checkin.updatedAt && (checkin.version || 1) > 1">
                  · Editado {{ formatTherapyDate(checkin.updatedAt) }}
                </span>
              </div>
              <p v-if="checkin.note" class="text-body-2 mt-2 mb-1">
                {{ checkin.note }}
              </p>
              <div class="d-flex flex-wrap ga-2">
                <v-chip
                  v-for="tag in checkin.tags || []"
                  :key="`${checkin.id}-${tag}`"
                  size="x-small"
                  color="secondary"
                  variant="tonal"
                >
                  {{ tag }}
                </v-chip>
              </div>
              <DiaryEntryControls v-if="diaryEvolutionQA && !checkin.archived &&
                  ((isPatientMode && activeTherapy && checkin.emotions) || (isPsychologistMode && checkin.kind))"
                :entry="checkin" :therapy-id="diaryTherapyId"
                :can-share="isPatientMode" :can-note="isPsychologistMode"
                @changed="loadCheckins" />
              <div v-if="manualDiaryQA && activeTherapy && isPatientMode && !checkin.archived && checkin.emotions"
                class="d-flex flex-wrap">
                <v-btn size="small" variant="text" @click="openCheckin(checkin)">Editar registro</v-btn>
                <v-btn size="small" variant="text" @click="archiveTarget = checkin">Archivar registro</v-btn>
              </div>
            </v-list-item>
          </v-list>
        </v-card-text>
      </v-card>

      <v-dialog v-if="manualDiaryQA && isPatientMode" :model-value="Boolean(archiveTarget)"
        :persistent="saving" @update:model-value="archiveTarget = null" max-width="480">
        <v-card title="¿Archivar este registro?">
          <v-card-text>Se conserva en Archivados y sale de los indicadores y de la vista del profesional.
            <v-alert v-if="saveError" type="error" class="mt-3">{{ saveError }}</v-alert>
          </v-card-text>
          <v-card-actions>
            <v-btn :disabled="saving" @click="archiveTarget = null">Volver</v-btn>
            <v-btn :loading="saving" @click="archiveEntry">Confirmar archivo</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
      <v-dialog :retain-focus="!careGuide.spotlight" v-if="isPatientMode" v-model="checkinDialog" class="bg-transparent" max-width="760">
        <v-card class="pa-4 card-backgoundcustom" elevation="2" variant="text">
          <v-card-title class="text-h6 font-weight-bold px-0 pt-0">
            {{ editingEntry ? "Editar registro emocional" : "Agregar registro emocional" }}
          </v-card-title>
          <v-card-text>
            <v-alert data-care-guide="emotion-visibility" v-if="activeTherapy" class="mb-4" type="info" variant="tonal">
              <template v-if="manualDiaryQA">
                Diario de {{ activeTherapy.terapeutaNombre || "esta terapia" }}.
                Tu profesional solo puede leerlo si tú autorizas compartir el diario de esta terapia.
                Puedes retirar el acceso desde la privacidad de la terapia.
              </template>
              <template v-else>
                Este registro y su nota serán visibles para el profesional vinculado
                a tu proceso: {{ activeTherapy.terapeutaNombre || 'tu profesional' }}.
                Terapia: {{ activeTherapy.id }}. El personal administrador autorizado también puede acceder.
              </template>
            </v-alert>
            <v-alert
              v-if="!activeTherapy"
              class="mb-4"
              color="warning"
              variant="tonal"
              icon="mdi-information-outline"
            >
              Cuando tengas una terapia activa podrás registrar estados
              emocionales asociados a tu proceso.
            </v-alert>
            <template v-if="manualDiaryQA">
              <h2 class="text-subtitle-1 mb-2">¿Qué sentiste?</h2>
              <div class="d-flex flex-wrap ga-2 mb-4" aria-label="Emociones">
                <v-btn v-for="mood in availableMoods" :key="mood" size="small"
                  :variant="form.emotions.includes(mood) ? 'flat' : 'outlined'"
                  color="secondary" :aria-pressed="form.emotions.includes(mood)"
                  :disabled="saving" @click="toggleMood(mood)">
                  {{ mood }}
                </v-btn>
              </div>
              <v-slider v-for="mood in form.emotions" :key="mood"
                v-model="form.intensities[mood]" :label="`Intensidad de ${mood}`"
                min="1" max="10" step="1" thumb-label="always" :disabled="saving" color="secondary" />
              <v-textarea v-model="form.note" label="¿Qué pasó? (opcional)"
                rows="2" counter="2000" maxlength="2000" variant="outlined" :disabled="saving" />
              <details>
                <summary class="mb-3">Energía, sueño y etiquetas (opcional)</summary>
                <div class="d-flex flex-wrap ga-3">
                  <v-select v-model="form.energy" :items="scaleOptions" label="Energía"
                    clearable variant="outlined" :disabled="saving" />
                  <v-select v-model="form.sleepQuality" :items="scaleOptions" label="Sueño"
                    clearable variant="outlined" :disabled="saving" />
                </div>
                <v-combobox v-model="form.tags" :items="tagSuggestions" label="Etiquetas" hint="Hasta 12 etiquetas" persistent-hint
                  multiple chips closable-chips variant="outlined" :disabled="saving" />
              </details>
              <v-alert v-if="saveError" type="error" class="mt-3">{{ saveError }}</v-alert>
            </template>
            <v-row v-else>
              <v-col cols="12" md="6">
                <v-select
                  v-model="form.mood"
                  :items="moodOptions"
                  label="Estado principal"
                  variant="outlined"
                  density="comfortable"
                />
              </v-col>
              <v-col cols="12" md="6">
                <v-combobox
                  v-model="form.tags"
                  :items="tagSuggestions"
                  label="Temas del día"
                  multiple
                  chips
                  closable-chips
                  variant="outlined"
                  density="comfortable"
                />
              </v-col>
              <v-col cols="12" md="4">
                <v-slider
                  v-model="form.intensity"
                  color="secondary"
                  label="Intensidad"
                  min="1"
                  max="10"
                  step="1"
                  thumb-label
                />
              </v-col>
              <v-col cols="12" md="4">
                <v-slider
                  v-model="form.energy"
                  color="secondary"
                  label="Energía"
                  min="1"
                  max="10"
                  step="1"
                  thumb-label
                />
              </v-col>
              <v-col cols="12" md="4">
                <v-slider
                  v-model="form.sleepQuality"
                  color="secondary"
                  label="Sueño"
                  min="1"
                  max="10"
                  step="1"
                  thumb-label
                />
              </v-col>
              <v-col cols="12">
                <v-textarea
                  v-model="form.note"
                  label="Nota compartida con tu profesional"
                  rows="3"
                  variant="outlined"
                  density="comfortable"
                />
              </v-col>
            </v-row>
          </v-card-text>
          <v-card-actions>
            <v-spacer />
            <v-btn
              class="pf-btn-ghost"
              variant="text"
              :disabled="saving"
              @click="checkinDialog = false"
            >
              Cancelar
            </v-btn>
            <v-btn
              class="pf-btn-secondary"
              color="secondary"
              variant="tonal"
              prepend-icon="mdi-content-save-outline"
              :loading="saving"
              :disabled="!canSave"
              @click="saveCheckin"
            >
              Guardar registro
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </v-container>
  </LayoutDefault>
</template>

<script setup>
import { careGuide } from "@/services/patientCareGuideService";
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import DiaryReminder from "@/components/Diary/DiaryReminder.vue";
import { diaryReminders28QA } from "@/services/notificationCenter30Service";
import LayoutDefault from "@/components/Layout/Layoutmain.vue";
import { useAuthStore } from "@/store/auth";
import { useAppContextStore } from "@/store/appContext";
import { getTherapistByUserUid } from "@/services/psicologoService";
import {
  getActiveTherapyByPatient, getTherapiesByPatient, getTherapiesByTherapist, sortTherapiesByCreation,
} from "@/services/terapiaService";
import DiaryEvolutionPanel from "@/components/Diary/DiaryEvolutionPanel.vue";
import DiaryEntryControls from "@/components/Diary/DiaryEntryControls.vue";
import TherapyAiDraft from "@/components/Diary/TherapyAiDraft.vue";
import TherapyAiSharing from "@/components/Diary/TherapyAiSharing.vue";
import TherapyAiContext from "@/components/Diary/TherapyAiContext.vue";
import TherapyLumisBalance from "@/components/Diary/TherapyLumisBalance.vue";
import {
  aiContext28QA, aiDraft28QA, aiDraftBalance28QA, aiShare28QA, diaryEvolutionQA, manageDiaryEvolution, manualDiaryQA, therapyDiaryPrivacyQA,
} from "@/services/therapyDiaryPrivacyService";
import TherapySelect from "@/components/Terapias/TherapySelect.vue";
import { formatTherapyDate } from "@/utils/therapyContext";
import {
  createEmotionalCheckin,
  amendManualDiaryEntry,
  emotionsForEntry,
  getCheckinsByPatient,
  getCheckinsByTherapist,
  getSharedCheckinsByTherapy,
} from "@/services/emotionalCheckinService";
import { getPermissionAwareMessage } from "@/utils/firebaseErrors";
import { createOperationId } from "@/services/citaService";

const lumisBalanceQA = import.meta.env.VITE_ENABLE_LUMIS_28_QA === "true" && manualDiaryQA;
const authStore = useAuthStore();
const appContext = useAppContextStore();
const { currentUser } = storeToRefs(authStore);

const activeTherapy = ref(null);
const diaryTherapies = ref([]);
const diaryTherapyId = ref("");
const diaryOptions = computed(() => diaryTherapies.value.map((therapy) => ({
  value: therapy.id,
  title: `${isPatientMode.value ? therapy.terapeutaNombre : therapy.pacienteNombre} · ${formatTherapyDate(therapy.fechaCreacion, { dateOnly: true })} · ${therapy.estado}`,
})));
const selectedDiary = computed(() => diaryTherapies.value.find((therapy) => therapy.id === diaryTherapyId.value));
const checkins = ref([]);
const aiSharingRefresh = ref(0);
const saveError = ref("");
const editingEntry = ref(null);
const archiveTarget = ref(null);
const showArchived = ref(false);
const activeEntries = computed(() => checkins.value.filter((entry) => entry.archived !== true));
const archivedEntries = computed(() => checkins.value.filter((entry) => entry.archived === true));
const period = ref("all");
const sinceSession = ref("");
function entryMillis(value) {
  if (typeof value?.toMillis === "function") return value.toMillis();
  return Date.parse(value);
}
const periodEntries = computed(() => {
  if (!diaryEvolutionQA || period.value === "all") return activeEntries.value;
  const cutoff = period.value === "session" ? Date.parse(sinceSession.value) :
    Date.now() - Number(period.value) * 86400000;
  return Number.isFinite(cutoff) ? activeEntries.value.filter((entry) =>
    entryMillis(entry.createdAt) >= cutoff) : activeEntries.value;
});
const visibleEntries = computed(() => showArchived.value ? archivedEntries.value : periodEntries.value);
const scaleOptions = Array.from({ length: 10 }, (_, index) => index + 1);
const loading = ref(false);
const saving = ref(false);
const errorMessage = ref("");
const checkinDialog = ref(false);
let loadRequestId = 0;
let contextVersion = 0;
let operationId = "";

const moodOptions = [
  "Tranquilo/a",
  "Ansioso/a",
  "Triste",
  "Motivado/a",
  "Irritable",
  "Cansado/a",
  "Confundido/a",
  "Esperanzado/a",
];

const tagSuggestions = [
  "Trabajo",
  "Familia",
  "Pareja",
  "Sueño",
  "Estudio",
  "Salud",
  "Relaciones",
  "Autocuidado",
];

const form = reactive({
  mood: null,
  emotions: [],
  intensities: {},
  intensity: 5,
  energy: 5,
  sleepQuality: 5,
  note: "",
  tags: [],
});

const availableMoods = computed(() => [...new Set([
  ...moodOptions, ...(editingEntry.value?.emotions || []).map(({ mood }) => mood),
])]);

const isPsychologistMode = computed(
  () => appContext.activeMode === "psychologist"
);
const isPatientMode = computed(() => appContext.activeMode === "patient");

const averageIntensity = computed(() => {
  const values = activeEntries.value.flatMap(emotionsForEntry)
    .map((emotion) => emotion.intensity).filter(Number.isFinite);
  if (!values.length) return "-";
  return (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1);
});

const latestMood = computed(() =>
  emotionsForEntry(activeEntries.value[0] || {}).map((emotion) => emotion.mood).join(", ") || "-");

const canSave = computed(
  () =>
    isPatientMode.value && !loading.value &&
    activeTherapy.value?.pacienteUid === currentUser.value?.uid &&
    Boolean(activeTherapy.value?.id) &&
    (manualDiaryQA ? form.emotions.length > 0 && form.tags.length <= 12 :
      typeof form.mood === "string" && form.mood.trim().length > 0)
);

watch(
  [() => currentUser.value?.uid, () => appContext.activeMode],
  () => {
    contextVersion += 1;
    diaryTherapies.value = [];
    period.value = appContext.activeMode === "psychologist" ? "session" : "all";
    showArchived.value = false;
    archiveTarget.value = null;
    diaryTherapyId.value = "";
    checkinDialog.value = false;
    saving.value = false;
    resetForm();
    loadCheckins();
  },
  { immediate: true, flush: "sync" }
);
function recheckProfessionalDiary() {
  if (!document.hidden && isPsychologistMode.value && diaryTherapyId.value) loadCheckins();
}
onMounted(() => {
  if (diaryEvolutionQA) document.addEventListener("visibilitychange", recheckProfessionalDiary);
});
onBeforeUnmount(() => {
  contextVersion += 1;
  loadRequestId += 1;
  if (diaryEvolutionQA) document.removeEventListener("visibilitychange", recheckProfessionalDiary);
});

function toggleMood(mood) {
  const index = form.emotions.indexOf(mood);
  if (index >= 0) {
    form.emotions.splice(index, 1);
    return;
  }
  form.intensities[mood] ??= 5;
  form.emotions.push(mood);
}

function openCheckin(entry = null) {
  resetForm();
  editingEntry.value = entry;
  if (entry) {
    form.emotions = entry.emotions.map(({ mood }) => mood);
    form.intensities = Object.fromEntries(entry.emotions.map(({ mood, intensity }) => [mood, intensity]));
    form.energy = entry.energy ?? null;
    form.sleepQuality = entry.sleepQuality ?? null;
    form.note = entry.note || "";
    form.tags = [...(entry.tags || [])];
  }
  operationId = createOperationId("emotion");
  checkinDialog.value = true;
}

function selectDiary(id) {
  if (!id || id === diaryTherapyId.value) return;
  contextVersion += 1;
  checkinDialog.value = false;
  saving.value = false;
  diaryTherapyId.value = id;
  period.value = isPsychologistMode.value ? "session" : "all";
  showArchived.value = false;
  archiveTarget.value = null;
  saveError.value = "";
  loadCheckins();
}

async function loadCheckins() {
  const requestId = ++loadRequestId;
  const uid = currentUser.value?.uid;
  const mode = appContext.activeMode;
  activeTherapy.value = null;
  checkins.value = [];
  errorMessage.value = "";
  loading.value = false;

  if (!uid) {
    activeTherapy.value = null;
    checkins.value = [];
    return;
  }

  loading.value = true;
  errorMessage.value = "";

  try {
    let items = [];
    let therapy = null;
    let since = "";

    if (therapyDiaryPrivacyQA) {
      const therapist = mode === "psychologist" ? await getTherapistByUserUid(uid) : null;
      const allowed = sortTherapiesByCreation(mode === "patient" ? await getTherapiesByPatient(uid, { fromServer: true }) :
        therapist?.id ? await getTherapiesByTherapist(therapist.id) : []);
      if (requestId !== loadRequestId) return;
      const active = allowed.filter((candidate) => candidate.estado === "activo");
      const available = manualDiaryQA && mode === "psychologist" ? active : allowed;
      diaryTherapies.value = available;
      const defaultDiary = manualDiaryQA && mode === "patient"
        ? (active.length === 1 ? active[0] : undefined)
        : (active[0] || available[0]);
      const selected = available.find((candidate) => candidate.id === diaryTherapyId.value) || defaultDiary;
      diaryTherapyId.value = selected?.id || "";
      if (selected) {
        if (mode === "patient") {
          therapy = selected.estado === "activo" ? selected : null;
          items = await getCheckinsByPatient(uid, selected.id);
        } else if (mode === "psychologist") {
          items = await getSharedCheckinsByTherapy(selected.id);
          if (diaryEvolutionQA) {
            const boundary = await manageDiaryEvolution(selected.id, "session_boundary");
            since = boundary.since;
            items = boundary.authorized ? items.filter((entry) =>
              entry.permissionRevision === boundary.permissionRevision) : [];
          }
        }
      }
    } else if (mode === "psychologist") {
      const therapist = await getTherapistByUserUid(uid);
      items = therapist?.id
        ? await getCheckinsByTherapist(therapist.id)
        : [];
    } else if (mode === "patient") {
      [therapy, items] = await Promise.all([
        getActiveTherapyByPatient(uid),
        getCheckinsByPatient(uid),
      ]);
    }

    if (requestId === loadRequestId) {
      activeTherapy.value = therapy;
      sinceSession.value = since;
      checkins.value = items;
    }
  } catch (error) {
    console.error("Error loading emotional checkins:", error);

    if (requestId === loadRequestId) {
      checkins.value = [];
      errorMessage.value = getPermissionAwareMessage(
        error,
        "No pudimos cargar los registros emocionales."
      );
    }
  } finally {
    if (requestId === loadRequestId) {
      loading.value = false;
    }
  }
}

async function saveCheckin() {
  if (!canSave.value || saving.value) return;

  saving.value = true;
  saveError.value = "";
  const version = contextVersion;

  try {
    const formData = {
      ...(manualDiaryQA ? {
        emotions: form.emotions.map((mood) => ({ mood, intensity: form.intensities[mood] })),
      } : { mood: form.mood.trim(), intensity: form.intensity }),
      ...(form.energy === null ? {} : { energy: form.energy }),
      ...(form.sleepQuality === null ? {} : { sleepQuality: form.sleepQuality }),
      note: form.note.trim(),
      tags: form.tags,
    };
    if (editingEntry.value) {
      await amendManualDiaryEntry({
        action: "edit", entryId: editingEntry.value.id,
        expectedVersion: editingEntry.value.version || 1,
        terapiaId: activeTherapy.value.id, ...formData,
      });
    } else {
      await createEmotionalCheckin({
        requestId: operationId, terapiaId: activeTherapy.value.id, ...formData,
      });
    }

    if (version !== contextVersion) return;
    window.dispatchEvent(
      new CustomEvent("ui-success", {
        detail: {
          title: "Registro guardado",
          message: editingEntry.value ? "Los cambios se guardaron." : "El registro emocional fue agregado al proceso.",
        },
      })
    );

    resetForm();
    checkinDialog.value = false;
    await loadCheckins();
  } catch (error) {
    if (version !== contextVersion) return;
    console.error("Error creating emotional checkin:", error);
    const message = getPermissionAwareMessage(error, "No se pudo guardar el registro emocional.");
    if (manualDiaryQA) saveError.value = message;
    else errorMessage.value = message;
  } finally {
    if (version === contextVersion) saving.value = false;
  }
}

async function archiveEntry() {
  if (!archiveTarget.value || !activeTherapy.value || saving.value) return;
  const version = contextVersion;
  saving.value = true;
  saveError.value = "";
  try {
    await amendManualDiaryEntry({
      action: "archive", entryId: archiveTarget.value.id,
      expectedVersion: archiveTarget.value.version || 1, terapiaId: activeTherapy.value.id,
    });
    if (version !== contextVersion) return;
    archiveTarget.value = null;
    window.dispatchEvent(new CustomEvent("ui-success", {
      detail: { title: "Registro archivado", message: "Puedes consultarlo desde Archivados." },
    }));
    await loadCheckins();
  } catch (error) {
    if (version === contextVersion) {
      saveError.value = getPermissionAwareMessage(error, "No se pudo archivar el registro.");
    }
  } finally {
    if (version === contextVersion) saving.value = false;
  }
}

function resetForm() {
  editingEntry.value = null;
  operationId = "";
  form.mood = null;
  form.intensity = 5;
  form.emotions = [];
  form.intensities = {};
  form.energy = manualDiaryQA ? null : 5;
  form.sleepQuality = manualDiaryQA ? null : 5;
  saveError.value = "";
  form.note = "";
  form.tags = [];
}
</script>

<style scoped>
.emotional-view {
  max-width: 1180px;
}

.emotional-stat-card {
  min-height: 124px;
}

.checkin-item {
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 8px;
}

@media (max-width: 600px) {
  .emotional-view :deep(.v-card-title) {
    line-height: 1.25;
  }
}
</style>
