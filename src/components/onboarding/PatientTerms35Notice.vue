<template>
  <v-alert v-if="access && !access.accepted" variant="tonal" type="info" class="mb-4">
    {{ access.requiresRenewal ? "Hay cambios sustanciales en los términos de prueba." : "Revisa los términos de prueba antes de completar la encuesta o reservar." }}
    <v-btn variant="text" :to="termsRoute(route.fullPath)">Revisar términos</v-btn>
  </v-alert>
  <v-btn v-else-if="access?.accepted && route.name === 'configuracion'"
    variant="text" :to="termsRoute(route.fullPath)">Mis términos de prueba</v-btn>
</template>

<script setup>
import { ref, watch } from "vue";
import { useRoute } from "vue-router";
import { callPatientTerms35, termsRoute } from "@/services/patientTerms35Service";
import { useAuthStore } from "@/store/auth";

const route = useRoute();
const auth = useAuthStore();
const access = ref(null);

watch([() => route.fullPath, () => auth.currentUser?.uid], async ([, uid], _, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  access.value = null;
  if (!uid) return;
  try {
    const result = await callPatientTerms35("check");
    if (current) access.value = result;
  } catch {
    // Existing sessions and account controls remain available if this notice cannot load.
  }
}, { immediate: true });
</script>
