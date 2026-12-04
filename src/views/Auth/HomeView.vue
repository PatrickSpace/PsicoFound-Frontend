<template>
  <div class="brand-system-scope">
    <v-row class="h-screen ma-0">
      <v-col class="bg-image d-md-flex d-sm-none d-none" cols="6"></v-col>
      <v-col class="bg-diagonal h-auto">
        <v-row>
          <v-col cols="1" xs="1"></v-col>
          <v-col cols="10">
            <v-row class="h-screen" justify="center">
              <v-col cols="12" class="d-flex" align-self="start">
                <v-toolbar class="home-auth-toolbar" color="transparent">
                  <v-spacer></v-spacer>
                  <v-btn
                    to="/login"
                    :disabled="navigation.pending"
                    class="pf-btn-ghost"
                    variant="text"
                  >
                    Iniciar sesión
                  </v-btn>
                  <v-btn
                    to="/registro"
                    :disabled="navigation.pending"
                    class="pf-btn-primary"
                  >
                    Registrarse
                  </v-btn>
                </v-toolbar>
              </v-col>

              <v-col cols="12" class="">
                <p v-if="showIncidentNotice" class="text-caption theme-contrast-text mb-2">
                  Prueba de incidencia · Web App
                </p>
                <img
                  src="@/assets/img/lurems-logo-principal-transparent.webp"
                  alt="Lurems"
                  class="home-logo mb-5"
                />
                <p
                  class="responsive-title-xl font-weight-bold theme-contrast-text"
                >
                  Estar bien no es negociable
                </p>
                <p class="text-body-1 theme-contrast-text mt-5 mb-15">
                  Cuéntanos qué necesitas y te acompañaremos a encontrar un
                  profesional afín a ti.
                </p>
                <v-btn
                  class="theme-contrast-text mb-15 pf-btn-ghost"
                  rounded="0"
                  variant="text"
                  append-icon="mdi-arrow-right"
                  to="/iniciarencuesta"
                  :disabled="navigation.pending"
                >
                  Encuentra a tu terapeuta
                </v-btn>
              </v-col>
              <v-col cols="12" class="d-flex my-5" align-self="end">
                <v-btn
                  append-icon="mdi-arrow-top-right"
                  class="theme-contrast-text text-body-1 d-flex pf-btn-ghost"
                  variant="text"
                  size="large"
                  to="/sesiones"
                  :disabled="navigation.pending"
                >
                  Ya cuento con un terapeuta
                </v-btn>
              </v-col>
              <v-col cols="12" class="pb-6">
                <router-link to="/terminos">Términos de uso</router-link>
                <router-link to="/privacidad" class="ml-4">Privacidad</router-link>
              </v-col>
            </v-row>
          </v-col>
        </v-row>
      </v-col>
    </v-row>
  </div>
</template>
<script setup>
import { useNavigationFeedback } from "@/composables/useNavigationFeedback";

const showIncidentNotice = ["preview", "production"].includes(import.meta.env.VITE_VERCEL_ENV) ||
  window.location.hostname === "psico-found-frontend.vercel.app";
const navigation = useNavigationFeedback();
</script>
<style scoped>
.bg-image {
  background-size: cover;
  background-repeat: no-repeat;
  background-position-y: bottom;
}

.home-logo {
  display: block;
  height: auto;
  width: 280px;
}

.home-auth-toolbar :deep(.v-toolbar__content) {
  gap: 12px;
}

@media (max-width: 420px) {
  .home-auth-toolbar :deep(.v-toolbar__content) {
    gap: 8px;
  }

  .home-auth-toolbar :deep(.v-btn) {
    min-width: 0;
    padding-inline: 14px !important;
  }
}
</style>
