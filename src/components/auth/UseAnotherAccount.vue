<template>
  <div v-if="authStore.currentUser" class="mt-3">
    <v-btn
      class="pf-btn-ghost"
      variant="text"
      prepend-icon="mdi-logout"
      :loading="authStore.switchingAccount"
      :disabled="authStore.switchingAccount"
      @click="switchAccount"
    >
      Usar otra cuenta
    </v-btn>
    <v-alert v-if="error" class="mt-2" type="error" variant="tonal" role="alert">
      {{ error }}
    </v-alert>
  </div>
</template>

<script setup>
import { ref } from "vue";
import { useRouter } from "vue-router";
import { useAuthStore } from "@/store/auth";

const authStore = useAuthStore();
const router = useRouter();
const error = ref("");

async function switchAccount() {
  if (authStore.switchingAccount) return;
  error.value = "";
  try {
    await authStore.leaveRegistrationAccount(() => router.replace("/login"));
  } catch {
    error.value = "No pudimos cerrar la sesión. Intenta nuevamente.";
  }
}
</script>
