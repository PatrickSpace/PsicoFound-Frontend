<template>
  <LayoutDefault layout>
    <CaseCenter34Panel v-if="identity" :key="identity" :mode="appContext.activeMode" />
  </LayoutDefault>
</template>

<script setup>
import { computed } from "vue";
import LayoutDefault from "@/components/Layout/Layoutmain.vue";
import CaseCenter34Panel from "@/components/CaseCenter34Panel.vue";
import { useAppContextStore } from "@/store/appContext";
import { useAuthStore } from "@/store/auth";

const appContext = useAppContextStore();
const auth = useAuthStore();
const identity = computed(() => {
  const uid = auth.currentUser?.uid;
  const mode = appContext.activeMode;
  if (uid && appContext.loadedForUid === uid && ["patient", "psychologist"].includes(mode) &&
      appContext.availableModes.some((item) => item.value === mode)) return `${uid}:${mode}`;
  return "";
});
</script>
