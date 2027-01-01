<template>
  <div class="help-menu">
    <v-menu :z-index="2500" location="top" content-class="help-menu-overlay" :close-on-content-click="true">
      <template #activator="{ props: menuProps }">
        <v-list-item v-bind="menuProps" class="help-menu__activator" prepend-icon="mdi-message-alert-outline"
          title="Ayuda" aria-label="Ayuda" rounded="lg" />
      </template>
      <v-list aria-label="Opciones de ayuda" density="compact" class="help-menu__list">
        <v-list-item v-if="supportAvailable" title="Hablar por WhatsApp" prepend-icon="mdi-whatsapp" @click="openSupport" />
        <v-list-item title="Reportar una incidencia" prepend-icon="mdi-alert-circle-outline" @click="openFeedback('error')" />
        <v-list-item title="Feedback de mejora" prepend-icon="mdi-lightbulb-on-outline" @click="openFeedback('sugerencia')" />
        <v-list-item title="Guía de funcionalidades" prepend-icon="mdi-compass-outline" @click="openGuide" />
      </v-list>
    </v-menu>
    <FeedbackDialog v-model="feedbackOpen" :intent="feedbackIntent" @saved="saved = true" />
    <v-snackbar v-model="saved" color="success" timeout="2500">Solicitud enviada correctamente.</v-snackbar>
  </div>
</template>

<script setup>
import { ref } from "vue";
import { useAuthStore } from "@/store/auth";
import FeedbackDialog from "@/components/Navigation/FeedbackDialog.vue";

const auth = useAuthStore();
const feedbackOpen = ref(false);
const feedbackIntent = ref("error");
const saved = ref(false);
const supportNumber = (import.meta.env.VITE_SUPPORT_WHATSAPP_NUMBER ?? "51994875357").trim().replace(/^\+/, "");
const supportAvailable = /^[1-9]\d{7,14}$/.test(supportNumber);
function openSupport() {
  const email = auth.currentUser?.email?.trim();
  const message = `Hola, vengo de la web de Lurems.${email ? ` Mi correo es: ${email}` : ""}`;
  window.open(`https://wa.me/${supportNumber}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
}
function openFeedback(intent) { feedbackIntent.value = intent; feedbackOpen.value = true; }
function openGuide() { window.dispatchEvent(new Event("lurems:open-functions-guide")); }
</script>

<style scoped>
.help-menu__activator { color: inherit; font-size: .875rem; min-height: 46px; }
.help-menu__list { max-height: min(75vh, 360px); overflow-y: auto; }
</style>
