<template>
  <v-card tag="section" variant="outlined" class="pa-4 mb-4">
    <h2 class="text-h6 mb-2">Evolución emocional</h2>
    <p class="text-body-2 mb-3">{{ professional
      ? "Frecuencia e intensidad calculadas con los campos compartidos."
      : "Frecuencia e intensidad según tus registros del periodo." }}</p>
    <v-select :model-value="period" :items="options" label="Periodo" variant="outlined"
      density="comfortable" @update:model-value="$emit('change', $event)" />
    <p v-if="!rows.length" class="text-body-2">No hay emociones para mostrar en este periodo.</p>
    <div v-for="row in rows" :key="row.mood" class="mb-4">
      <h3 class="text-subtitle-2">{{ row.mood }}</h3>
      <div class="text-body-2 mt-1">Frecuencia: {{ row.count }}</div>
      <div class="diary-bar" aria-hidden="true">
        <span :style="{ width: (row.count / maxCount) * 100 + '%' }" />
      </div>
      <div v-if="row.mean !== null" class="text-body-2 mt-1">
        Intensidad media: {{ number.format(row.mean) }}/10
      </div>
      <div v-if="row.mean !== null" class="diary-bar" aria-hidden="true">
        <span :style="{ width: row.mean * 10 + '%' }" />
      </div>
    </div>
  </v-card>
</template>

<script setup>
import { computed } from "vue";
import { emotionsForEntry } from "@/services/emotionalCheckinService";

const props = defineProps({
  entries: { type: Array, required: true },
  period: { type: String, required: true },
  professional: Boolean,
  hasSession: Boolean,
});
defineEmits(["change"]);

const options = computed(() => [
  ...(props.professional ? [{ title: props.hasSession ? "Desde la última sesión" : "Todo (sin sesiones realizadas)", value: "session" }] : []),
  { title: "Últimos 7 días", value: "7" },
  { title: "Últimos 30 días", value: "30" },
  { title: "Todo el historial", value: "all" },
]);
const number = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 1 });
const rows = computed(() => {
  const grouped = new Map();
  for (const emotion of props.entries.flatMap(emotionsForEntry)) {
    if (!emotion.mood) continue;
    const row = grouped.get(emotion.mood) || { mood: emotion.mood, count: 0, sum: 0, measured: 0 };
    row.count += 1;
    if (Number.isFinite(emotion.intensity) && emotion.intensity >= 1 && emotion.intensity <= 10) {
      row.sum += emotion.intensity;
      row.measured += 1;
    }
    grouped.set(emotion.mood, row);
  }
  return [...grouped.values()].map((row) => ({
    ...row, mean: row.measured ? row.sum / row.measured : null,
  })).sort((a, b) => b.count - a.count || a.mood.localeCompare(b.mood, "es"));
});
const maxCount = computed(() => Math.max(1, ...rows.value.map((row) => row.count)));
</script>

<style scoped>
.diary-bar {
  max-inline-size: 32rem;
  height: 0.35rem;
  border-radius: 1rem;
  background: rgba(var(--v-theme-secondary), 0.15);
}
.diary-bar span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: rgb(var(--v-theme-secondary));
}
</style>
