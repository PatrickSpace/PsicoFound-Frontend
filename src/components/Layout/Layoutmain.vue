<template>
  <div
    class="screen layout-shell"
    :data-user-role="appContext.activeMode"
    
  >
    <NavBar />
    <NavDrawer />
    <v-progress-linear
      v-if="appContext.loading"
      class="context-progress"
      color="secondary"
      indeterminate
    />
    <v-main class="layout-main-content">
      <v-container class="layout-container px-10">
        <PatientTerms35Notice v-if="patientTerms35QA && appContext.activeMode === 'patient'" />
        <PatientCareGuide />
        <ProductGuide hide-launcher />
        <slot name="default"></slot>
      </v-container>
    </v-main>
    <BottomNav />
  </div>
</template>

<script setup>
import { defineAsyncComponent } from "vue";
import { patientTerms35QA } from "@/services/patientTerms35Service";
import NavDrawer from "@/components/Navigation/NavDrawer.vue";
import PatientCareGuide from "@/components/onboarding/PatientCareGuide.vue";
import ProductGuide from "@/components/onboarding/ProductGuide.vue";
import NavBar from "@/components/Navigation/NavBar.vue";
import BottomNav from "@/components/Navigation/BottomNav.vue";
import { useAppContextStore } from "@/store/appContext";

const PatientTerms35Notice = defineAsyncComponent(() => import("@/components/onboarding/PatientTerms35Notice.vue"));
const appContext = useAppContextStore();
</script>
<style>
.context-progress {
  left: 0;
  position: fixed;
  right: 0;
  top: var(--v-layout-top, 64px);
  z-index: 1006;
}

.layout-main-content {
  min-height: 100dvh;
  min-height: 100svh;
  padding-top: 88px !important;
  padding-bottom: calc(80px + env(safe-area-inset-bottom)) !important;
  overflow: visible;
}

.layout-shell {
  min-height: 100dvh;
  min-height: 100svh;
  overflow: visible;
  position: relative;
  width: 100%;
}

.layout-shell > .layout-main-content,
.layout-shell > .context-progress {
  position: relative;
  z-index: 1;
}

.layout-container {
  margin-inline: auto;
  max-width: 1180px !important;
  padding-inline: 24px;
  width: 100%;
}

@media (max-width: 599px) {
  .layout-main-content {
    padding-left: 0 !important;
    padding-right: 0 !important;
    padding-top: 112px !important;
    padding-bottom: calc(104px + env(safe-area-inset-bottom)) !important;
  }

  .layout-container {
    max-width: none !important;
    padding-inline: 16px;
    padding-top: 0;
    width: 100%;
  }

  .layout-container > .v-container {
    padding-top: 0;
  }
}

@media (min-width: 1280px) {
  .context-progress {
    left: var(--app-drawer-width, 320px);
  }

  .layout-main-content {
    padding-bottom: 24px;
  }

  .layout-container {
    padding-inline: 32px;
  }
}
</style>
