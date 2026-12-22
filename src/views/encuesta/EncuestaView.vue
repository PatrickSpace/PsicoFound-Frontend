<template>
  <v-app class="brand-system-scope survey-page bg-diagonal min-dvh-page">
    <v-app-bar
      app
      class="responsive-app-bar"
      color="transparent"
      :elevation="0"
    >
      <v-app-bar-title class="theme-contrast-text">
        <MainLogo compact />
      </v-app-bar-title>
      <v-spacer></v-spacer>

      <!--
      <v-btn append-icon="mdi-arrow-top-right" class="theme-contrast-text text-body-1 my-5 pf-btn-ghost" variant="text" size="large"
        to="psicologos">
        Buscar terapeuta por nombre
      </v-btn>
      -->
    </v-app-bar>
    <v-main>
      <v-container class="survey-container" fluid>
        <ProductGuide />
        <v-alert
          v-if="therapyNotice"
          class="survey-therapy-notice mb-3"
          type="info"
          variant="tonal"
          role="status"
          data-testid="survey-active-therapies"
        >
          {{ therapyNotice.message }}
          <RouterLink :to="therapyNotice.to" class="font-weight-medium ml-1">
            {{ therapyNotice.label }}
          </RouterLink>
        </v-alert>
        <ConversationalSurvey />
      </v-container>
    </v-main>
  </v-app>
</template>

<script setup>
import { computed, shallowRef, watch } from "vue";
import { RouterLink } from "vue-router";
import { useAuthStore } from "@/store/auth";
import { useAppContextStore } from "@/store/appContext";
import { getTherapiesByPatient } from "@/services/terapiaService";
import { surveyTherapyNotice } from "@/utils/patientTherapyEntry";
import ProductGuide from "@/components/onboarding/ProductGuide.vue";
import MainLogo from "@/components/Common/MainLogo.vue";
import ConversationalSurvey from "@/components/encuesta/ConversationalSurvey.vue";

const authStore = useAuthStore();
const appContext = useAppContextStore();
const therapies = shallowRef([]);
const therapyNotice = computed(() => surveyTherapyNotice(therapies.value));
const patientUid = computed(() => {
  const uid = authStore.currentUser?.uid;
  return appContext.loadedForUid === uid && appContext.hasPatientAccess &&
    appContext.activeMode === "patient" ? uid : "";
});
watch(patientUid, async (uid, _oldUid, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  therapies.value = [];
  if (!uid) return;
  try {
    const results = await getTherapiesByPatient(uid, { fromServer: true });
    if (current) therapies.value = results;
  } catch {
    // The notice is informational: a failed read should not prevent the survey.
  }
}, { immediate: true });
</script>

<style scoped>
.survey-container {
  height: calc(100dvh - var(--v-layout-top, 64px));
  max-width: 960px;
  display: flex;
  flex-direction: column;
  padding-top: 16px;
  padding-bottom: 16px;
}

.survey-therapy-notice { flex: none; }

.survey-page {
  background: transparent !important;
}

:global(.v-theme--light .survey-page) {
  background: transparent !important;
}

@media (max-width: 720px) {
  .survey-container {
    height: calc(100dvh - var(--v-layout-top, 64px));
    padding: 10px 12px calc(12px + env(safe-area-inset-bottom));
  }
}
</style>
