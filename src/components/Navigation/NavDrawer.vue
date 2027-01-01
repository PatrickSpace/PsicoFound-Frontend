<template>
  <v-navigation-drawer
    data-care-guide="navigation"
    v-if="lgAndUp"
    floating
    class="app-nav-drawer bg-transparent"
    :class="isPatient ? 'app-nav-drawer--patient' : 'app-nav-drawer--psychologist'"
    :width="224"
    app
  >
    <div class="nav-drawer-content fill-height d-flex flex-column">
      <div class="drawer-header">
        <RouterLink
          class="drawer-brand"
          to="/dashboard"
          aria-label="Ir al inicio de Lurems"
        >
          <img
            :src="brandLogo"
            alt="Lurems"
            class="drawer-brand__image"
          />
        </RouterLink>
      </div>
      <v-container class="nav-list-viewport d-flex pa-0" fluid>
        <v-list
          class="nav-list d-flex w-100 flex-column"
          nav
          variant="text"
        >
          <v-list-item v-for="item in items" :key="item.link"
            class="nav-list-item" :prepend-icon="item.icon" :to="item.link"
            :aria-label="item.name" rounded="lg">
            <p class="nav-list-item__label">{{ item.name }}</p>
          </v-list-item>
        </v-list>
      </v-container>
      <div class="drawer-footer">
        <HelpMenu />
        <v-list-item class="drawer-footer__item" prepend-icon="mdi-cog-outline"
          to="/configuracion" aria-label="Configuración" rounded="lg">
          <span>Configuración</span>
        </v-list-item>
      </div>
    </div>
  </v-navigation-drawer>
</template>
<script setup>
import HelpMenu from "@/components/Navigation/HelpMenu.vue";
import brandLogo from "@/assets/img/lurems-logo-principal-transparent.webp";
import { computed } from "vue";
import { useDisplay } from "vuetify";
import { RouterLink } from "vue-router";
import { useAppContextStore } from "@/store/appContext";

const appContext = useAppContextStore();
const { lgAndUp } = useDisplay();
const isPatient = computed(() => appContext.activeMode === "patient");
// The desktop drawer has one fixed width for both modes; legacy collapse preferences are ignored.
if (typeof document !== "undefined") document.documentElement.style.setProperty("--app-drawer-width", "224px");

const navigationByMode = {
  patient: [
    { name: "Home", icon: "mdi-view-dashboard-outline", link: "/dashboard" },
    { name: "Mis sesiones", icon: "mdi-calendar-month-outline", link: "/sesiones" },
    {
      name: "Registro emocional",
      icon: "mdi-emoticon-outline",
      link: "/registro-emocional",
    },
    { name: "Progreso en terapia", icon: "mdi-finance", link: "/progreso" },
    {
      name: "Historial terapéutico",
      icon: "mdi-book-open-page-variant",
      link: "/historial",
    },
  ],
  psychologist: [
    { name: "Agenda", icon: "mdi-account-tie", link: "/psicologo/sesiones" },
    { name: "Pacientes", icon: "mdi-account-group", link: "/pacientes" },
    { name: "Seguimiento", icon: "mdi-finance", link: "/progreso" },
    {
      name: "Registros emocionales",
      icon: "mdi-emoticon-outline",
      link: "/registro-emocional",
    },
    {
      name: "Historial terapéutico",
      icon: "mdi-book-open-page-variant",
      link: "/historial",
    },
    {
      name: "Herramientas",
      icon: "mdi-tools",
      link: "/herramientas",
    },
  ],
};

const items = computed(
  () => navigationByMode[appContext.activeMode] || []
);
</script>

<style scoped>
.app-nav-drawer { z-index: 1200 !important; }
.app-nav-drawer--patient {
  --drawer-accent: var(--lurems-patient-primary, #2d725a);
  --drawer-active-text: var(--lurems-patient-dark, #1f5442);
  --drawer-active-bg: var(--lurems-patient-soft, #edfAf4);
}
.app-nav-drawer--psychologist {
  --drawer-accent: var(--lurems-psychologist-primary, #4d44a0);
  --drawer-active-text: var(--lurems-psychologist-dark, #383188);
  --drawer-active-bg: var(--lurems-psychologist-soft, #f0eeff);
}
.nav-drawer-content {
  background: #fff;
  border-right: 1px solid #e2eeeb;
  font-family: Poppins, sans-serif;
  min-height: 0;
  overflow: hidden;
  padding: 24px 14px 16px;
}
.drawer-header { flex: 0 0 auto; margin-bottom: 22px; }
.drawer-brand { display: flex; height: 88px; overflow: hidden; align-items: flex-start; padding-left: 4px; }
.drawer-brand__image { display: block; height: auto; width: 140px; max-width: 140px; }
.nav-list-viewport {
  flex: 1 1 0;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
.nav-list { gap: 4px; margin-block: 0; overflow: visible; padding: 2px 0; }
.nav-list-item { border-radius: 8px !important; font-size: .875rem; font-weight: 500; min-height: 46px; }
.nav-list-item__label { white-space: normal; overflow-wrap: anywhere; line-height: 1.25; }
.nav-list :deep(.v-list-item__prepend) { background: transparent; height: 24px; width: 24px; min-width: 24px; margin-right: 12px; }
.nav-list :deep(.v-list-item__prepend > .v-icon) { margin-inline-end: 0; }
.nav-list :deep(.v-list-item__spacer) { display: none; }
.app-nav-drawer .nav-list :deep(.v-list-item--active) {
  background: var(--drawer-active-bg) !important;
  border-left: 3px solid var(--drawer-accent);
  color: var(--drawer-active-text) !important;
}
.nav-list :deep(.v-list-item--active .v-list-item__overlay) { background: transparent !important; opacity: 0 !important; }
.drawer-footer { border-top: 1px solid #e2eeeb; color: var(--drawer-active-text); flex: 0 0 auto; padding-top: 12px; }
.drawer-footer__item { font-size: .875rem; min-height: 46px; }
.nav-list-viewport::-webkit-scrollbar { width: 6px; }
.nav-list-viewport::-webkit-scrollbar-thumb { background: var(--drawer-accent); border-radius: 999px; }
@media (max-height: 850px) and (min-width: 1280px) {
  .nav-drawer-content { padding-top: 20px; }
  .drawer-header { margin-bottom: 18px; }
}
</style>
