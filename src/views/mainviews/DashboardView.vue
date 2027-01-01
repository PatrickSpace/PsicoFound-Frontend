<template>
  <LayoutDefault layout>
    <div class="dashboard-shell">
      <div class="page-header">
        <div class="page-header__copy">
          <p class="page-header__eyebrow text-overline text-secondary mb-1">Inicio</p>
          <h1 class="text-h4 font-weight-bold">Bienvenido, {{ username }}</h1>
          <v-btn
            v-if="therapiesReady && !therapyError && selectedTherapy"
            class="mt-3"
            color="secondary"
            variant="tonal"
            :to="{ name: 'encuesta' }"
          >
            Buscar otro terapeuta
          </v-btn>
        </div>
        <v-divider class="page-header-divider" />
      </div>

      <v-skeleton-loader v-if="!therapiesReady" class="card-backgoundcustom" type="heading, paragraph" />

      <v-alert v-else-if="therapyError" type="warning" variant="tonal">
        No pudimos cargar tus terapias.
        <v-btn variant="text" @click="therapyRetry++">Reintentar</v-btn>
      </v-alert>

      <template v-else>
        <section v-if="route.query.view === 'terapias-activas'" class="mb-4" aria-labelledby="active-therapies-title">
          <h2 id="active-therapies-title" class="text-h6 mb-2">Mis terapias activas</h2>
          <v-list v-if="activeTherapies.length" class="card-backgoundcustom" data-testid="active-therapy-list">
            <v-list-item
              v-for="therapy in activeTherapies"
              :key="therapy.id"
              :title="therapy.terapeutaNombre || 'Terapia activa'"
              :subtitle="'Inicio: ' + formatTherapyDate(therapy.fechaCreacion, { dateOnly: true })"
              :to="{ name: 'terapiadetail', query: { id: therapy.id, contextMode: 'patient' } }"
              append-icon="mdi-chevron-right"
            />
          </v-list>
          <p v-else class="text-body-2">Ya no tienes terapias activas.</p>
        </section>

        <template v-if="selectedTherapy">
          <TherapySelect
            v-if="therapies.length > 1"
            v-model="selectedTherapyId"
            :items="therapyOptions"
            class="mb-3"
            label="Terapia"
            variant="outlined"
            density="comfortable"
            hide-details
          />
          <p v-else class="text-body-2 text-medium-emphasis mb-3">
            {{ therapistLabel(selectedTherapy) }}
          </p>

          <section data-care-guide="summary">
            <v-card data-testid="dashboard-next-session" class="pa-4 mb-4 card-backgoundcustom dashboard-card dashboard-card--highlight" elevation="0" variant="flat">
              <v-card-title tag="h2" class="d-flex align-center ga-2 text-h6 font-weight-bold px-0 pt-0">
                <v-icon color="secondary" size="small">mdi-calendar-clock-outline</v-icon>
                Tu próxima sesión
              </v-card-title>
              <v-card-text class="px-0">
                <v-skeleton-loader v-if="appointmentsState === 'loading'" type="heading, text" />
                <p v-else-if="appointmentsState === 'error'">No pudimos cargar el horario de tus sesiones.</p>
                <template v-else-if="nextAppointment">
                  <p class="text-h5 font-weight-bold mb-2" data-testid="dashboard-next-date">{{ nextAppointment.label }}</p>
                  <v-chip :color="nextAppointment.confirmed ? 'success' : 'warning'" size="small" variant="tonal">
                    {{ nextAppointment.confirmed ? "Confirmada" : "Pendiente de confirmación" }}
                  </v-chip>
                </template>
                <p v-else>Sin próxima sesión agendada</p>
              </v-card-text>
              <v-card-actions class="px-0 pb-0">
                <v-btn class="pf-btn-primary dashboard-action" variant="flat" :to="sessionsRoute" append-icon="mdi-arrow-right">
                  Ir a Mis sesiones
                </v-btn>
                <v-btn v-if="appointmentsState === 'error'" variant="text" @click="dataRetry++">Reintentar</v-btn>
              </v-card-actions>
            </v-card>

            <v-card class="pa-4 card-backgoundcustom dashboard-card" elevation="0" variant="flat" data-testid="dashboard-progress">
              <v-card-title tag="h2" class="d-flex align-center ga-2 text-h6 font-weight-bold px-0 pt-0">
                <v-icon color="secondary" size="small">mdi-chart-line</v-icon>
                Tu progreso
              </v-card-title>
              <v-card-text class="px-0">
                <v-row>
                  <v-col cols="12" sm="6">
                    <h3 class="text-body-1 font-weight-medium">Sesiones realizadas</h3>
                    <v-skeleton-loader v-if="appointmentsState === 'loading'" type="text" />
                    <p v-else-if="appointmentsState === 'error'">No pudimos verificar el recuento.</p>
                    <p v-else-if="completedSessionsCount" class="text-h5 font-weight-bold" data-testid="dashboard-completed-sessions">
                      {{ completedSessionsCount }}
                    </p>
                    <p v-else>Aún no hay sesiones realizadas registradas.</p>
                  </v-col>
                  <v-col cols="12" sm="6">
                    <h3 class="text-body-1 font-weight-medium">Metas registradas</h3>
                    <v-skeleton-loader v-if="goalsState === 'loading'" type="text" />
                    <p v-else-if="goalsState === 'error'">No pudimos cargar tus metas.</p>
                    <template v-else-if="goals.length">
                      <p class="text-h5 font-weight-bold" data-testid="dashboard-registered-goals">{{ goals.length }}</p>
                      <p v-if="activeGoalsCount" data-testid="dashboard-active-goals">{{ activeGoalsCount }} en curso</p>
                      <p v-if="achievedGoalsCount" data-testid="dashboard-achieved-goals">{{ achievedGoalsCount }} logradas</p>
                    </template>
                    <p v-else-if="!longTermGoals.length">Aún no hay metas registradas.</p>
                    <p v-else>{{ longTermGoals.length }} de largo plazo</p>
                  </v-col>
                </v-row>
                <section v-if="longTermGoals.length" class="mt-4" aria-labelledby="dashboard-long-term">
                  <h3 id="dashboard-long-term" class="text-body-1 font-weight-medium">Metas de largo plazo</h3>
                  <ul class="pl-5 mt-2">
                    <li v-for="goal in longTermGoals" :key="goal.id" class="mb-2" data-testid="dashboard-long-term-goal">
                      <strong>{{ goal.title }}</strong> · {{ goalStatusLabel(goal.status) }}
                      <div class="text-caption">Actualizada: {{ formatTherapyDate(goal.updatedAt, { dateOnly: true }) }}</div>
                    </li>
                  </ul>
                  <p class="text-caption text-medium-emphasis">{{ LONG_TERM_ADJUSTMENT_NOTICE }}</p>
                </section>
              </v-card-text>
              <v-card-actions class="px-0 pb-0">
                <v-btn class="dashboard-action dashboard-action--secondary" variant="outlined" :to="progressRoute" append-icon="mdi-arrow-right">Ver progreso</v-btn>
                <v-btn v-if="goalsState === 'error'" variant="text" @click="dataRetry++">Reintentar metas</v-btn>
              </v-card-actions>
            </v-card>
          </section>
        </template>

        <v-card v-else class="pa-4 card-backgoundcustom dashboard-card dashboard-card--highlight" elevation="0" variant="flat">
          <v-card-title tag="h2" class="px-0">Aún no tienes una terapia</v-card-title>
          <v-card-text class="px-0">
            Encuentra un profesional con quien iniciar tu proceso.
          </v-card-text>
          <v-card-actions class="px-0">
            <RouterLink class="lurems-action-link" to="/encuesta">
              Encontrar terapeuta <span aria-hidden="true">→</span>
            </RouterLink>
          </v-card-actions>
        </v-card>
      </template>
    </div>
  </LayoutDefault>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import { useRoute } from "vue-router";
import LayoutDefault from "@/components/Layout/Layoutmain.vue";
import TherapySelect from "@/components/Terapias/TherapySelect.vue";
import { useAgendaClock } from "@/composables/useAgendaClock";
import { useAppContextStore } from "@/store/appContext";
import { useAuthStore } from "@/store/auth";
import { getPatientTherapyAppointments } from "@/services/citaService";
import { getItemsForTherapies } from "@/services/followupService";
import { getTherapiesByPatient } from "@/services/terapiaService";
import { goalStatusLabel, isLongTermGoal, LONG_TERM_ADJUSTMENT_NOTICE } from "@/utils/longTermGoals";
import { resolveHomeName } from "@/utils/homeName";
import { resolveSchedule } from "@/utils/dateTime";
import { formatTherapyDate, isActiveTherapy, itemsForContext } from "@/utils/therapyContext";

const route = useRoute();
const { currentUser, userName: defaultName } = storeToRefs(useAuthStore());
const { userProfile, loadedForUid } = storeToRefs(useAppContextStore());
const uid = computed(() => currentUser.value?.uid || "");
const username = computed(() => resolveHomeName({
  uid: uid.value,
  loadedForUid: loadedForUid.value,
  profile: userProfile.value,
  defaultName: defaultName.value,
}));
const agendaNow = useAgendaClock();
const therapies = ref([]);
const activeTherapies = computed(() => therapies.value.filter(isActiveTherapy));
const therapiesReady = ref(false);
const therapyError = ref(false);
const selectedTherapyId = ref("");
const therapyRetry = ref(0);
const dataRetry = ref(0);
const appointments = ref([]);
const goals = ref([]);
const longTermGoals = ref([]);
const appointmentsState = ref("loading");
const goalsState = ref("loading");

const selectedTherapy = computed(() => therapies.value.find((therapy) => therapy.id === selectedTherapyId.value));
const therapistLabel = (therapy) => `${therapy.terapeutaNombre || "Profesional sin nombre"} · ${therapy.estado || "Estado sin registrar"}`;
const therapyOptions = computed(() => therapies.value.map((therapy) => ({
  value: therapy.id,
  title: `${therapistLabel(therapy)} · Inicio: ${formatTherapyDate(therapy.fechaCreacion, { dateOnly: true })} · ${therapy.id}`,
})));
const sessionsRoute = computed(() => ({ path: "/sesiones", query: { therapyId: selectedTherapyId.value } }));
const progressRoute = computed(() => ({
  path: "/progreso",
  query: { contextMode: "patient", therapyId: selectedTherapyId.value },
}));

const appointmentStatus = (appointment) => String(appointment.estado || "").trim().toLowerCase();
const nextAppointment = computed(() => appointments.value
  .filter((appointment) => ["pendiente", "confirmada"].includes(appointmentStatus(appointment)))
  .map((appointment) => ({ ...resolveSchedule(appointment), confirmed: appointmentStatus(appointment) === "confirmada" }))
  .filter((schedule) => schedule.start && schedule.start > agendaNow.value)
  .sort((a, b) => a.start - b.start)[0]);
const completedSessionsCount = computed(() => appointments.value
  .filter((appointment) => ["realizada", "completada"].includes(appointmentStatus(appointment))).length);
const activeGoalsCount = computed(() => goals.value.filter((goal) => goal.status === "active").length);
const achievedGoalsCount = computed(() => goals.value.filter((goal) => goal.status === "achieved").length);

watch([uid, therapyRetry], ([patientUid], previous, onCleanup) => {
  therapiesReady.value = !patientUid;
  therapyError.value = false;
  if (patientUid !== previous?.[0]) {
    selectedTherapyId.value = "";
    therapies.value = [];
  }
  if (!patientUid) return;

  let current = true;
  getTherapiesByPatient(patientUid, { fromServer: true }).then((records) => {
    if (!current) return;
    const owned = records.filter((record) => record.pacienteUid === patientUid);
    if (!owned.some((record) => record.id === selectedTherapyId.value)) {
      selectedTherapyId.value = (owned.find(isActiveTherapy) || owned[0])?.id || "";
    }
    therapies.value = owned;
    therapiesReady.value = true;
  }).catch(() => {
    if (!current) return;
    selectedTherapyId.value = "";
    therapies.value = [];
    therapyError.value = true;
    therapiesReady.value = true;
  });
  onCleanup(() => { current = false; });
}, { immediate: true, flush: "sync" });

watch([uid, selectedTherapyId, () => selectedTherapy.value?.terapeutaId, dataRetry],
  ([patientUid, therapyId], _, onCleanup) => {
    appointments.value = [];
    goals.value = [];
    longTermGoals.value = [];
    appointmentsState.value = "loading";
    goalsState.value = "loading";
    const therapy = selectedTherapy.value;
    if (!patientUid || !therapyId || therapy?.pacienteUid !== patientUid) return;

    let current = true;
    getPatientTherapyAppointments(patientUid, therapyId).then((records) => {
      if (!current) return;
      appointments.value = records;
      appointmentsState.value = "ready";
    }).catch(() => {
      if (!current) return;
      appointments.value = [];
      appointmentsState.value = "error";
    });
    getItemsForTherapies("therapy_goals", [therapy], { fromServer: true }).then((records) => {
      if (!current) return;
      const scopedGoals = itemsForContext(records, [therapy], "patient", patientUid);
      goals.value = scopedGoals.filter((goal) => !goal.goalType);
      longTermGoals.value = scopedGoals.filter(isLongTermGoal);
      goalsState.value = "ready";
    }).catch(() => {
      if (current) goalsState.value = "error";
    });
    onCleanup(() => { current = false; });
  }, { immediate: true });
</script>

<style scoped>
.dashboard-shell .v-card.dashboard-card {
  background: var(--pf-card-bg, #fff) !important;
  border: 1px solid var(--pf-card-border, rgba(69, 169, 154, .16)) !important;
  border-radius: var(--pf-subcard-radius, 16px) !important;
  box-shadow: var(--pf-subcard-shadow, 0 3px 8px rgba(26, 58, 56, .055)) !important;
}
.dashboard-shell .v-card.dashboard-card.dashboard-card--highlight {
  background: #ffffff !important;
  border-color: #eadfb8 !important;
}
@property --dashboard-light-angle {
  syntax: "<angle>";
  initial-value: 0deg;
  inherits: false;
}
.dashboard-shell .v-card.dashboard-card--highlight::after {
  content: "";
  position: absolute;
  inset: -1px;
  z-index: 3;
  padding: 3px;
  border-radius: inherit;
  pointer-events: none;
  background: conic-gradient(from var(--dashboard-light-angle), transparent 0deg,
    transparent 292deg, rgba(242, 201, 76, .3) 310deg,
    rgba(242, 201, 76, 1) 338deg, transparent 360deg);
  -webkit-mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
  mask-composite: exclude;
  animation: dashboard-light-orbit 2.8s ease-in-out infinite;
}
@keyframes dashboard-light-orbit {
  from { --dashboard-light-angle: 0deg; }
  to { --dashboard-light-angle: 360deg; }
}
@media (prefers-reduced-motion: reduce) {
  .dashboard-shell .v-card.dashboard-card--highlight::after { animation: none; opacity: .45; }
}
.dashboard-shell .dashboard-card--highlight :deep(.v-card-text p) {
  color: #285d52 !important;
}
.dashboard-shell .v-btn.dashboard-action {
  min-height: 36px !important;
  height: 36px !important;
  padding-inline: 14px !important;
  font-size: 0.875rem !important;
}
@media (max-width: 600px) {
  .dashboard-shell .dashboard-card--highlight :deep(.v-card-text p) {
  color: #285d52 !important;
}
.dashboard-shell .v-btn.dashboard-action { min-height: 44px !important; height: 44px !important; }
}
.dashboard-shell .dashboard-action.pf-btn-primary { background: #075c4a !important; color: #fff !important; box-shadow: none !important; }
.dashboard-shell .dashboard-action.pf-btn-primary:hover { background: #064b3d !important; }
.dashboard-shell .dashboard-action--secondary {
  background: transparent !important;
  color: #075c4a !important;
  border-color: #8dbdb0 !important;
}
.dashboard-shell .dashboard-action:focus-visible {
  outline: 2px solid #075c4a;
  outline-offset: 3px;
}
.dashboard-shell :deep(.v-card-title) {
  white-space: normal;
}
</style>
