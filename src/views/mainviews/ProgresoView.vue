<template>
  <LayoutDefault layout>
    <v-container class="progress-view pa-0">
      <div class="page-header">
        <div class="page-header__row">
          <div class="page-header__copy">
            <p class="page-header__eyebrow text-overline text-secondary mb-1">
              Seguimiento terapéutico
            </p>
            <h1 class="text-h4 font-weight-bold">{{ isPsychologistMode ? "Seguimiento de pacientes" : "Mis objetivos terapéuticos" }}</h1>
            <p class="text-body-1 text-medium-emphasis mt-2 mb-0">
              {{ isPsychologistMode ? "Consulta objetivos por paciente y terapia; registra avances en procesos activos." : "Consulta y actualiza los objetivos de tu propio proceso." }}
            </p>
          </div>
          <div class="page-header__actions">
            <v-chip
              v-if="isPatientMode"
              :color="isProfileReady ? 'success' : 'warning'"
              variant="tonal"
              :prepend-icon="isProfileReady ? 'mdi-account-check-outline' : 'mdi-clock-outline'"
            >
              {{ isProfileReady ? "Perfil listo" : "Perfil en progreso" }}
            </v-chip>
          </div>
        </div>
        <v-divider class="page-header-divider" />
      </div>

      <v-alert
        v-if="profileError"
        class="mb-5"
        color="warning"
        variant="tonal"
        icon="mdi-alert-outline"
      >
        {{ profileError }}
      </v-alert>

      <ActiveTherapySummaryCard
        v-if="isPatientMode && activeTherapy"
        :therapy="activeTherapy"
        :therapist="activeTherapyTherapist"
        :main-reason="mainReason"
        :loading-therapist="loadingActiveTherapist"
      />

      <v-card data-care-guide="goals" :data-care-guide-state="goalsError ? 'error' : loadingGoals ? 'loading' : (goals.length || longTermGoals.length) ? 'ready' : 'empty'" class="pa-4 mb-6 card-backgoundcustom" elevation="2" variant="text">
        <v-card-title class="d-flex align-center ga-2 text-h6 font-weight-bold px-0 pt-0">
          <v-icon color="secondary" size="small">mdi-bullseye-arrow</v-icon>
          Objetivos terapéuticos
        </v-card-title>
        <v-card-text>
          <v-divider class="mb-4"></v-divider>

          <v-alert
            v-if="goalsError"
            class="mb-4"
            color="warning"
            variant="tonal"
            icon="mdi-alert-outline"
          >
            {{ goalsError }}
          </v-alert>

          <TherapyContextFilters :therapies="therapies" :professional="isPsychologistMode"
            v-model:patient="patientFilter" v-model:therapy="therapyFilter" v-model:status="statusFilter"
            :statuses="[{ title: 'Activos', value: 'active' }, { title: 'Alcanzados', value: 'achieved' }]" />
          <v-btn class="pf-btn-secondary mb-4" :loading="loadingGoals" @click="workspace.refresh">Actualizar</v-btn>
          <v-progress-linear v-if="loadingGoals" indeterminate class="mb-4" />
          <section class="mb-6" aria-labelledby="long-term-heading" data-testid="long-term-goals">
            <div class="d-flex flex-wrap align-center justify-space-between ga-2 mb-3">
              <h3 id="long-term-heading" class="text-subtitle-1 font-weight-bold">Metas de largo plazo</h3>
              <v-btn v-if="isPsychologistMode" color="secondary" variant="tonal"
                prepend-icon="mdi-plus" :disabled="!longTermEditingEnabled || !canOpenGoalDialog" @click="openLongTermDialog()">
                Registrar meta
              </v-btn>
            </div>
            <p v-if="isPsychologistMode && !longTermEditingEnabled" class="text-caption text-medium-emphasis mb-2">
              El registro de metas de largo plazo aún no está habilitado en este entorno.
            </p>
            <p v-if="!loadingGoals && !goalsError && !longTermGoals.length" class="text-body-2">
              {{ isPsychologistMode ? 'Registra una meta cuando la acuerdes con el paciente.' : 'Aún no tienes metas de largo plazo registradas en esta selección.' }}
            </p>
            <v-row v-if="longTermGoals.length" class="mt-0">
              <v-col v-for="goal in longTermGoals" :key="goal.id" cols="12" md="6">
                <v-card class="pa-4" variant="outlined" data-testid="long-term-goal">
                  <p v-if="isPsychologistMode" class="text-caption mb-1">{{ goal.pacienteNombre || 'Paciente' }} · {{ goal.terapiaId }}</p>
                  <div class="d-flex align-start justify-space-between ga-3">
                    <h4 class="text-subtitle-1 font-weight-bold">{{ goal.title }}</h4>
                    <v-chip size="small" variant="tonal" :color="goal.status === 'achieved' ? 'success' : 'secondary'">
                      {{ goalStatusLabel(goal.status) }}
                    </v-chip>
                  </div>
                  <p v-if="goal.description" class="text-body-2 mt-2">{{ goal.description }}</p>
                  <p class="text-caption mt-2">Actualizada: {{ formatTherapyDate(goal.updatedAt, { dateOnly: true }) }}</p>
                  <p v-if="goal.lastNote" class="text-body-2 mt-2"><strong>Última revisión:</strong> {{ goal.lastNote }}</p>
                  <p v-if="isPatientMode" class="text-caption text-medium-emphasis mt-2">{{ LONG_TERM_ADJUSTMENT_NOTICE }}</p>
                  <v-expansion-panels v-if="previousGoalVersions(goal).length" class="mt-3" variant="accordion">
                    <v-expansion-panel title="Versiones anteriores">
                      <v-expansion-panel-text>
                        <div v-for="entry in previousGoalVersions(goal)" :key="entry.id" class="mb-3">
                          <strong>{{ entry.title }}</strong> · {{ goalStatusLabel(entry.status) }}
                          <p v-if="entry.description">{{ entry.description }}</p>
                          <p v-if="entry.note">{{ entry.note }}</p>
                          <p class="text-caption">{{ formatTherapyDate(entry.createdAt, { dateOnly: true }) }}</p>
                        </div>
                      </v-expansion-panel-text>
                    </v-expansion-panel>
                  </v-expansion-panels>
                  <v-btn v-if="isPsychologistMode" class="mt-3" variant="text" color="secondary"
                    :disabled="!longTermEditingEnabled || !canUpdate(goal)" @click="openLongTermDialog(goal)">Revisar meta</v-btn>
                </v-card>
              </v-col>
            </v-row>
          </section>

          <v-row class="mb-4" align="stretch">
            <v-col cols="12" md="4" class="d-flex">
              <v-card class="pa-4 card-backgoundcustom flex-grow-1 progress-stat-card" elevation="2" variant="text">
                <div class="d-flex align-center justify-space-between ga-3">
                  <div>
                    <div class="text-body-2 text-medium-emphasis">Registrados</div>
                    <div class="text-h4 font-weight-bold mt-1">{{ goals.length }}</div>
                    <div class="text-caption text-medium-emphasis">Objetivos totales</div>
                  </div>
                  <v-avatar color="secondary" variant="tonal" rounded="lg">
                    <v-icon>mdi-flag-outline</v-icon>
                  </v-avatar>
                </div>
              </v-card>
            </v-col>
            <v-col cols="12" md="4" class="d-flex">
              <v-card class="pa-4 card-backgoundcustom flex-grow-1 progress-stat-card" elevation="2" variant="text">
                <div class="d-flex align-center justify-space-between ga-3">
                  <div>
                    <div class="text-body-2 text-medium-emphasis">En progreso</div>
                    <div class="text-h4 font-weight-bold mt-1">{{ activeGoalsCount }}</div>
                    <div class="text-caption text-medium-emphasis">Seguimiento activo</div>
                  </div>
                  <v-avatar color="warning" variant="tonal" rounded="lg">
                    <v-icon>mdi-chart-timeline-variant</v-icon>
                  </v-avatar>
                </div>
              </v-card>
            </v-col>
            <v-col cols="12" md="4" class="d-flex">
              <v-card class="pa-4 card-backgoundcustom flex-grow-1 progress-stat-card" elevation="2" variant="text">
                <div class="d-flex align-center justify-space-between ga-3">
                  <div>
                    <div class="text-body-2 text-medium-emphasis">Alcanzados</div>
                    <div class="text-h4 font-weight-bold mt-1">{{ achievedGoalsCount }}</div>
                    <div class="text-caption text-medium-emphasis">Metas completadas</div>
                  </div>
                  <v-avatar color="success" variant="tonal" rounded="lg">
                    <v-icon>mdi-check-decagram-outline</v-icon>
                  </v-avatar>
                </div>
              </v-card>
            </v-col>
          </v-row>

          <v-empty-state
            v-if="!loadingGoals && !goalsError && goals.length === 0"
            headline="Aún no hay objetivos terapéuticos"
            text="Registra metas de trabajo para seguir avances entre sesiones."
            icon="mdi-flag-outline"
          ></v-empty-state>

          <v-row v-else align="stretch" class="mb-4">
            <v-col
              v-for="goal in goals" data-testid="goal-card"
              :key="goal.id"
              cols="12"
              md="6"
              class="d-flex"
            >
              <v-card class="goal-card card-backgoundcustom flex-grow-1 pa-4" elevation="2" variant="text">
                <div class="d-flex flex-column flex-sm-row justify-space-between ga-3 mb-3">
                  <div>
                    <p v-if="isPsychologistMode" class="text-subtitle-2 mb-1">{{ goal.pacienteNombre || 'Paciente' }}</p>
                    <p class="text-caption mb-2">Terapia: {{ goal.terapiaId }}</p>
                    <h2 class="text-subtitle-1 font-weight-bold mb-1">
                      {{ goal.title }}
                    </h2>
                    <div class="text-caption text-medium-emphasis">
                      {{ goal.category || "Proceso terapéutico" }}
                      <span v-if="goal.targetDate">• meta {{ goal.targetDate }}</span>
                    </div>
                  </div>
                  <v-chip
                    :color="goal.status === 'achieved' ? 'success' : 'warning'"
                    size="small"
                    variant="tonal"
                    class="align-self-start"
                  >
                    {{ goal.status === "achieved" ? "Alcanzado" : "Activo" }}
                  </v-chip>
                </div>
                <v-card-text class="pa-0">
                  <p class="mb-4 text-body-2">{{ goal.description || "Sin descripción." }}</p>
                  <v-progress-linear
                    :model-value="Number(goal.progress || 0)"
                    color="secondary"
                    height="10"
                    rounded
                  />
                  <div class="d-flex justify-space-between mt-2">
                    <span class="text-caption">{{ Number(goal.progress || 0) }}%</span>
                    <span class="text-caption text-medium-emphasis">avance registrado</span>
                  </div>
                  <p v-if="goal.legacyNote || (goal.lastNote && !goal.progressHistory?.length)" class="text-caption text-medium-emphasis mt-3">
                    Nota anterior conservada (sin fecha ni autor registrados): {{ goal.legacyNote || goal.lastNote }}
                  </p>
                <v-expansion-panels v-if="goal.progressHistory?.length" class="mt-4">
                    <v-expansion-panel title="Historial de avances">
                      <v-expansion-panel-text>
                        <div v-for="entry in goal.progressHistory" :key="entry.id" class="mb-3" data-testid="goal-progress-entry">
                          <strong>{{ entry.progress }}% · {{ entry.kind === 'reopened' ? 'Reapertura' : entry.kind === 'correction' ? 'Corrección' : 'Avance' }}</strong>
                          <p>{{ entry.note || 'Sin nota' }}</p>
                          <p class="text-caption">{{ entry.authorName || entry.authorUid }} · {{ formatTherapyDate(entry.createdAt) }}</p>
                        </div>
                      </v-expansion-panel-text>
                    </v-expansion-panel>
                  </v-expansion-panels>
                </v-card-text>
                <v-card-actions class="px-0 pb-0 pt-4">
                  <v-btn
                    color="secondary"
                    variant="tonal"
                    prepend-icon="mdi-chart-line"
                    :disabled="!canUpdate(goal)" @click="openGoalProgressDialog(goal)"

        class="pf-btn-secondary">
                    Actualizar avance
                  </v-btn>
                </v-card-actions>
              </v-card>
            </v-col>
          </v-row>

          <v-card class="pa-4 mt-4 card-backgoundcustom" elevation="2" variant="text">
            <div class="d-flex flex-column flex-md-row align-md-center justify-space-between ga-3">
              <div>
                <h3 class="text-subtitle-1 font-weight-bold mb-1">Crear objetivo</h3>
                <p class="text-body-2 text-medium-emphasis mb-0">
                  Registra una meta de seguimiento para medir el avance terapéutico.
                </p>
              </div>
              <v-btn
                color="secondary"
                variant="tonal"
                prepend-icon="mdi-plus"
                :disabled="!canOpenGoalDialog"
                @click="openGoalDialog"
                class="pf-btn-secondary align-self-start align-self-md-center"
              >
                Crear objetivo
              </v-btn>
            </div>
            <v-alert
              v-if="!activeTherapies.length"
              class="mt-4 mb-0"
              color="warning"
              variant="tonal"
              icon="mdi-information-outline"
            >
              Necesitas una terapia activa para crear objetivos de seguimiento.
            </v-alert>
          </v-card>
        </v-card-text>
      </v-card>

      <v-dialog v-model="longTermDialog" max-width="640" :persistent="savingLongTerm">
        <v-card class="pa-3">
          <v-card-title>{{ editingLongTerm ? 'Revisar meta de largo plazo' : 'Registrar meta de largo plazo' }}</v-card-title>
          <v-form @submit.prevent="submitLongTerm">
            <v-card-text>
              <v-alert v-if="longTermError" type="error" variant="tonal" class="mb-4">{{ longTermError }}</v-alert>
              <TherapySelect v-if="!editingLongTerm" v-model="longTermForm.therapyId" :items="therapistTherapyOptions"
                label="Terapia activa" item-title="title" item-value="value" :disabled="savingLongTerm" />
              <v-text-field v-model.trim="longTermForm.title" label="Meta acordada" maxlength="160" counter
                variant="outlined" :disabled="savingLongTerm" />
              <v-textarea v-model.trim="longTermForm.description" label="Descripción compartida (opcional)" maxlength="2000"
                rows="2" variant="outlined" :disabled="savingLongTerm" />
              <v-select v-if="editingLongTerm" v-model="longTermForm.status" :items="longTermStatuses"
                label="Estado" variant="outlined" :disabled="savingLongTerm" />
              <v-textarea v-model.trim="longTermForm.note" label="Nota de revisión compartida (opcional)" maxlength="2000"
                hint="El paciente podrá leerla. No incluyas notas clínicas privadas." persistent-hint
                rows="2" variant="outlined" :disabled="savingLongTerm" />
            </v-card-text>
            <v-card-actions>
              <v-spacer />
              <v-btn variant="text" :disabled="savingLongTerm" @click="longTermDialog = false">Cancelar</v-btn>
              <v-btn type="submit" color="secondary" variant="tonal" :loading="savingLongTerm"
                :disabled="!canSaveLongTerm">Guardar meta</v-btn>
            </v-card-actions>
          </v-form>
        </v-card>
      </v-dialog>

      <v-dialog v-model="goalDialog" class="bg-transparent" max-width="760">
        <v-card class="pa-4 card-backgoundcustom" elevation="2" variant="text">
          <v-card-title class="text-h6 font-weight-bold px-0 pt-0">
            Crear objetivo
          </v-card-title>
          <v-card-text>
              <v-alert v-if="actionError" type="error" class="mb-3">{{ actionError }}</v-alert>
              <v-alert
                v-if="!activeTherapies.length"
                class="mb-4"
                color="warning"
                variant="tonal"
                icon="mdi-information-outline"
              >
                Necesitas una terapia activa para crear objetivos de seguimiento.
              </v-alert>
              <v-row>
                <v-col cols="12" md="6">
                  <TherapySelect
                    v-model="goalForm.therapyId"
                    :items="therapistTherapyOptions"
                    item-title="title"
                    item-value="value"
                    :label="isPsychologistMode ? 'Paciente / terapia' : 'Mi terapia'"
                    variant="outlined"
                    density="comfortable"
                  />
                </v-col>
                <v-col cols="12" md="6">
                  <v-text-field
                    v-model="goalForm.title"
                    label="Objetivo"
                    variant="outlined"
                    density="comfortable"
                  />
                </v-col>
                <v-col cols="12" md="6">
                  <v-text-field
                    v-model="goalForm.category"
                    label="Categoría"
                    variant="outlined"
                    density="comfortable"
                  />
                </v-col>
                <v-col cols="12" md="6">
                  <v-text-field
                    v-model="goalForm.targetDate"
                    label="Fecha objetivo"
                    type="date"
                    variant="outlined"
                    density="comfortable"
                  />
                </v-col>
                <v-col cols="12">
                  <v-textarea
                    v-model="goalForm.description"
                    label="Descripción"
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
              variant="text"
              :disabled="savingGoal"
              @click="goalDialog = false"
              class="pf-btn-ghost"
            >
              Cancelar
            </v-btn>
            <v-btn
              color="secondary"
              variant="tonal"
              prepend-icon="mdi-plus"
              :loading="savingGoal"
              :disabled="!canCreateGoal"
              @click="saveGoal"
              class="pf-btn-secondary"
            >
              Crear objetivo
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog v-model="goalProgressDialog" class="bg-transparent" max-width="620">
        <v-card class="pa-4 card-backgoundcustom" elevation="2" variant="text">
          <v-card-title class="text-h6 font-weight-bold px-0 pt-0">Actualizar objetivo</v-card-title>
          <v-card-text>
            <v-alert v-if="actionError" type="error" class="mb-3">{{ actionError }}</v-alert>
            <p class="mb-4 text-body-2 text-medium-emphasis">{{ selectedGoal?.title }}</p>
            <v-text-field v-model.number="goalProgressForm.progress" label="Avance (%)" type="number" min="0" max="100" variant="outlined" />
            <v-textarea
              v-model="goalProgressForm.note"
              label="Nota de avance"
              rows="3"
              variant="outlined"
              density="comfortable"
            />
            <p class="text-body-2">{{ Number(goalProgressForm.progress) === 100 ? 'Alcanzado (100%)' : 'Activo' }}. Al reducir el avance o reabrir, explica el motivo en la nota.</p>
          </v-card-text>
          <v-card-actions>
            <v-spacer />
            <v-btn variant="text" @click="goalProgressDialog = false"
        class="pf-btn-ghost">
              Cancelar
            </v-btn>
            <v-btn
              color="secondary"
              variant="tonal"
              :loading="savingGoalProgress"
              @click="saveGoalProgress"

        class="pf-btn-secondary">
              Guardar
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </v-container>
  </LayoutDefault>
</template>
<script setup>
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import LayoutDefault from "@/components/Layout/Layoutmain.vue";
import ActiveTherapySummaryCard from "@/components/Terapias/ActiveTherapySummaryCard.vue";
import TherapyContextFilters from "@/components/Terapias/TherapyContextFilters.vue";
import TherapySelect from "@/components/Terapias/TherapySelect.vue";
import { useTherapyWorkspace } from "@/composables/useTherapyWorkspace";
import { watchProfile } from "@/services/conversationService";
import { getTherapistById } from "@/services/psicologoService";
import { createTherapyGoal, getGoalsForTherapies, saveLongTermGoal, updateTherapyGoalProgress } from "@/services/therapyGoalService";
import { isProfileReadyForRecommendations } from "@/services/matchingService";
import { formatTherapyDate, isActiveTherapy, therapyLabel } from "@/utils/therapyContext";

import { canEditLongTermGoalsInQa, goalStatusLabel, isLongTermGoal, LONG_TERM_ADJUSTMENT_NOTICE, previousGoalVersions } from "@/utils/longTermGoals";

import { useAppContextStore } from "@/store/appContext";

const appContext = useAppContextStore();
const workspace = useTherapyWorkspace(getGoalsForTherapies);
const { therapies, professional: isPsychologistMode, visibleItems, loading: loadingGoals,
  patientFilter, therapyFilter, statusFilter, activeTherapies, selectionKey, mode, uid } = workspace;
const goals = computed(() => visibleItems.value.filter((goal) => !isLongTermGoal(goal)));
const longTermGoals = computed(() => visibleItems.value.filter(isLongTermGoal));
const isPatientMode = computed(() => mode.value === "patient");
const profile = ref(null);
const profileError = ref("");
const actionError = ref("");
const goalsError = computed(() => workspace.error.value || actionError.value);
const activeTherapy = computed(() => isPatientMode.value ? therapies.value.find(isActiveTherapy) : null);
const activeTherapyTherapist = ref(null);
const loadingActiveTherapist = ref(false);
let unsubscribeProfile;
let personalGeneration = 0;
const mainReason = computed(() => profile.value?.motivoConsulta || "En exploración");
const isProfileReady = computed(() => isProfileReadyForRecommendations(profile.value));
const activeGoalsCount = computed(() => goals.value.filter((g) => g.status !== "achieved").length);
const achievedGoalsCount = computed(() => goals.value.filter((g) => g.status === "achieved").length);
const therapistTherapyOptions = computed(() => activeTherapies.value.map((t) => ({ title: therapyLabel(t), value: t.id })));
const goalDialog = ref(false);
const goalProgressDialog = ref(false);
const selectedGoal = ref(null);
const savingGoal = ref(false);
const savingGoalProgress = ref(false);
const goalForm = reactive({ therapyId: "", title: "", description: "", category: "Proceso terapéutico", targetDate: "" });
const goalProgressForm = reactive({ progress: 0, note: "", achieved: false });
const selectedTherapy = computed(() => activeTherapies.value.find((t) => t.id === goalForm.therapyId));
const canCreateGoal = computed(() => Boolean(selectedTherapy.value && goalForm.title.trim() && !loadingGoals.value));
const canOpenGoalDialog = computed(() => activeTherapies.value.length > 0 && !loadingGoals.value);
let formTicket = "";
let longTermTicket = "";
const longTermEditingEnabled = computed(() => import.meta.env.VITE_ENABLE_LONG_TERM_GOALS === "true" ||
  canEditLongTermGoalsInQa({
    origin: globalThis.location?.origin, uid: uid.value,
    profileUid: appContext.loadedForUid, profile: appContext.userProfile,
  }));
const longTermDialog = ref(false);
const editingLongTerm = ref(null);
const longTermError = ref("");
const savingLongTerm = ref(false);
const longTermForm = reactive({ therapyId: "", title: "", description: "", status: "active", note: "" });
const longTermStatuses = [{ title: "En curso", value: "active" }, { title: "Lograda", value: "achieved" }];
const canSaveLongTerm = computed(() => longTermEditingEnabled.value && isPsychologistMode.value && !loadingGoals.value &&
  Boolean(longTermForm.title.trim()) && activeTherapies.value.some((t) => t.id === longTermForm.therapyId));

function openLongTermDialog(goal = null) {
  if (!longTermEditingEnabled.value || !isPsychologistMode.value || (goal ? !canUpdate(goal) : !canOpenGoalDialog.value)) return;
  longTermTicket = workspace.capture();
  editingLongTerm.value = goal;
  longTermError.value = "";
  Object.assign(longTermForm, {
    therapyId: goal?.terapiaId || (activeTherapies.value.length === 1 ? activeTherapies.value[0].id : ""),
    title: goal?.title || "", description: goal?.description || "", status: goal?.status || "active", note: "",
  });
  longTermDialog.value = true;
}

async function submitLongTerm() {
  if (!canSaveLongTerm.value || savingLongTerm.value || !workspace.isCurrent(longTermTicket)) return;
  const ticket = longTermTicket;
  const editing = editingLongTerm.value;
  savingLongTerm.value = true;
  longTermError.value = "";
  try {
    await saveLongTermGoal({
      action: editing ? "update" : "create", mode: "psychologist", terapiaId: longTermForm.therapyId,
      title: longTermForm.title, description: longTermForm.description,
      status: longTermForm.status, note: longTermForm.note,
      ...(editing ? { goalId: editing.id, expectedVersion: editing.version } : {}),
    });
    if (workspace.isCurrent(ticket)) await workspace.refresh();
  } catch (cause) {
    if (workspace.isCurrent(ticket)) longTermError.value = cause.code === "functions/not-found"
      ? "El guardado de metas aún no está disponible en este entorno."
      : cause.message || "No se pudo guardar la meta.";
  } finally {
    if (workspace.isCurrent(ticket)) savingLongTerm.value = false;
  }
}
function canUpdate(goal) {
  return !loadingGoals.value && (!isPsychologistMode.value ||
    therapies.value.some((t) => t.id === goal.terapiaId && isActiveTherapy(t)));
}
function openGoalDialog() {
  formTicket = workspace.capture();
  goalForm.therapyId = activeTherapies.value[0]?.id || "";
  goalDialog.value = true;
}
function resetForms() {
  longTermDialog.value = false;
  longTermError.value = "";
  savingLongTerm.value = false;
  editingLongTerm.value = null;
  Object.assign(longTermForm, { therapyId: "", title: "", description: "", status: "active", note: "" });
  goalDialog.value = false;
  goalProgressDialog.value = false;
  selectedGoal.value = null;
  Object.assign(goalForm, { therapyId: "", title: "", description: "", category: "Proceso terapéutico", targetDate: "" });
  Object.assign(goalProgressForm, { progress: 0, note: "", achieved: false });
  actionError.value = "";
  savingGoal.value = false;
  savingGoalProgress.value = false;
}
watch(selectionKey, resetForms, { flush: "sync" });
watch([uid, isPatientMode], ([userId, patientMode]) => {
  const generation = ++personalGeneration;
  unsubscribeProfile?.();
  profile.value = null;
  profileError.value = "";
  if (!userId || !patientMode) return;
  unsubscribeProfile = watchProfile(userId, (value) => {
    if (generation === personalGeneration) profile.value = value;
  }, () => {
    if (generation === personalGeneration) profileError.value = "No pudimos cargar tu perfil inicial.";
  });
}, { immediate: true, flush: "sync" });
watch(() => activeTherapy.value?.terapeutaId, async (id, _, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  activeTherapyTherapist.value = null;
  loadingActiveTherapist.value = Boolean(id);
  if (!id) return;
  try {
    const value = await getTherapistById(id);
    if (current) activeTherapyTherapist.value = value;
  } catch {
    if (current) profileError.value = "No pudimos cargar los datos de tu profesional.";
  } finally {
    if (current) loadingActiveTherapist.value = false;
  }
});
onBeforeUnmount(() => { personalGeneration++; unsubscribeProfile?.(); });
async function saveGoal() {
  if (!canCreateGoal.value || savingGoal.value || !workspace.isCurrent(formTicket)) return;
  const ticket = formTicket;
  savingGoal.value = true;
  try {
    await createTherapyGoal({ ...goalForm, terapiaId: selectedTherapy.value.id, mode: mode.value });
    if (workspace.isCurrent(ticket)) await workspace.refresh();
  } catch (error) {
    if (workspace.isCurrent(ticket)) actionError.value = error.message || "No se pudo crear el objetivo.";
  } finally {
    if (workspace.isCurrent(ticket)) savingGoal.value = false;
  }
}
function openGoalProgressDialog(goal) {
  if (!canUpdate(goal)) return;
  formTicket = workspace.capture();
  selectedGoal.value = goal;
  Object.assign(goalProgressForm, { progress: Number(goal.progress || 0), note: "", achieved: goal.status === "achieved" });
  goalProgressDialog.value = true;
}
async function saveGoalProgress() {
  if (!selectedGoal.value || !canUpdate(selectedGoal.value) || savingGoalProgress.value || !workspace.isCurrent(formTicket)) return;
  const ticket = formTicket;
  savingGoalProgress.value = true;
  try {
    await updateTherapyGoalProgress({ goal: selectedGoal.value, progress: Number(goalProgressForm.progress),
      note: goalProgressForm.note.trim(), mode: mode.value });
    if (workspace.isCurrent(ticket)) await workspace.refresh();
  } catch (error) {
    if (workspace.isCurrent(ticket)) actionError.value = error.message || "No se pudo guardar el avance.";
  } finally {
    if (workspace.isCurrent(ticket)) savingGoalProgress.value = false;
  }
}
</script>

<style scoped>
.progress-view {
  max-width: 1180px;
}

.progress-stat-card {
  min-height: 124px;
}

.goal-card {
  border-radius: 8px;
}

@media (max-width: 600px) {
  .progress-view :deep(.v-card-title) {
    line-height: 1.25;
  }
}
</style>
