<template>
  <OnboardingShell
    eyebrow="Revisión profesional"
    :title="formalizationEnrolled ? 'Formalización profesional QA' : 'Tu solicitud está en revisión'"
    :subtitle="formalizationEnrolled ? 'Completa la revisión y el acuerdo de prueba.' : 'Un administrador validará tus datos antes de habilitar la vista profesional.'"
  >
    <Formalization37Agreement v-if="formalization37QA && appContext.userProfile?.latestPsychologistRequestId"
      @enrolled="formalizationEnrolled = $event" />
    <div v-if="!formalizationEnrolled" class="pending-state">
      <v-avatar color="warning" variant="tonal" size="72">
        <v-icon size="38">mdi-clock-check-outline</v-icon>
      </v-avatar>
      <div>
        <h2 class="text-h5 font-weight-bold">Cuenta creada correctamente</h2>
        <p class="text-body-1 text-medium-emphasis mt-2 mb-0">
          Te avisaremos cuando la revisión termine.
          <template v-if="hasCompletedPatientRegistration">
            Mientras tanto puedes usar Lurems como paciente con la misma cuenta.
          </template>
        </p>
      </div>
    </div>

    <v-alert
      v-if="errorMessage"
      class="mt-5"
      color="error"
      icon="mdi-alert-circle-outline"
      variant="tonal"
    >
      {{ errorMessage }}
    </v-alert>

    <div class="pending-actions mt-7">
      <v-btn v-if="!formalizationEnrolled"
        class="pf-btn-secondary"
        prepend-icon="mdi-refresh"
        :loading="checking"
        @click="checkStatus"
      >
        Revisar estado
      </v-btn>
      <v-btn v-if="appContext.canActivatePatientProfile" class="pf-btn-secondary"
        :to="{ name: 'patient-onboarding', query: { activation: 'patient' } }">
        Activar perfil de paciente
      </v-btn>
      <v-btn
        v-if="hasCompletedPatientRegistration"
        class="pf-btn-primary"
        append-icon="mdi-arrow-right"
        @click="openPatientView"
      >
        Ir a mi vista de paciente
      </v-btn>
      <v-btn
        v-else
        class="pf-btn-primary"
        append-icon="mdi-arrow-right"
        :to="{ name: 'home' }"
      >
        Ir a inicio
      </v-btn>
    </div>
  </OnboardingShell>
</template>

<script setup>
import Formalization37Agreement from "@/components/onboarding/Formalization37Agreement.vue";
import { formalization37QA } from "@/services/formalization37Service";
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import OnboardingShell from "@/components/onboarding/OnboardingShell.vue";
import { auth } from "@/plugins/Firebase/firebase";
import { useAppContextStore } from "@/store/appContext";
import { getLatestPsychologistRequestByUser } from "@/services/psychologistRequestService";

const router = useRouter();
const appContext = useAppContextStore();
const formalizationEnrolled = ref(false);
const checking = ref(false);
const errorMessage = ref("");
const hasCompletedPatientRegistration = computed(() =>
  appContext.hasPatientAccess &&
  appContext.userProfile?.patientOnboardingStatus === "complete"
);

async function checkStatus() {
  checking.value = true;
  errorMessage.value = "";

  try {
    const request = await getLatestPsychologistRequestByUser(
      auth.currentUser?.uid
    );

    if (request?.status === "approved") {
      await appContext.loadForUser(auth.currentUser.uid, { force: true });
      appContext.setActiveMode("psychologist");
      await router.replace("/psicologo/sesiones");
      return;
    }

    if (request?.status === "rejected") {
      await router.replace("/onboarding/psicologo");
      return;
    }

    window.dispatchEvent(
      new CustomEvent("ui-success", {
        detail: {
          title: "Solicitud en revisión",
          message: "Aún no hay cambios en el estado de tu solicitud.",
        },
      })
    );
  } catch (error) {
    console.error("Professional status error:", error);
    errorMessage.value = "No pudimos consultar el estado. Intenta nuevamente.";
  } finally {
    checking.value = false;
  }
}

async function openPatientView() {
  const uid = auth.currentUser?.uid;
  if (!uid || !hasCompletedPatientRegistration.value) return;

  await appContext.loadForUser(uid, { force: true });
  if (uid !== auth.currentUser?.uid || !hasCompletedPatientRegistration.value) return;
  appContext.setActiveMode("patient");
  await router.push("/dashboard");
}
</script>

<style scoped>
.pending-state {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 22px;
  padding-block: 18px;
}

.pending-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 12px;
}

@media (max-width: 600px) {
  .pending-state {
    grid-template-columns: 1fr;
  }

  .pending-actions {
    align-items: stretch;
    flex-direction: column-reverse;
  }

  .pending-actions :deep(.v-btn) {
    width: 100%;
  }
}
</style>
