<template>
  <v-dialog v-model="open" max-width="540" aria-labelledby="notification-center-title" scrollable>
    <template #activator="{ props: activatorProps }">
      <v-badge :content="count > 99 ? '99+' : (count ?? 0)" :model-value="count > 0"
        color="secondary" offset-x="4" offset-y="4">
        <v-btn v-bind="activatorProps" icon variant="text" class="inbox-bell" :aria-label="bellLabel">
          <v-icon>mdi-bell-outline</v-icon>
        </v-btn>
      </v-badge>
    </template>

    <v-card class="inbox-card">
      <v-card-title class="inbox-heading">
        <h2 id="notification-center-title" class="text-h6">Notificaciones</h2>
        <v-btn variant="text" size="small" @click="open = false">Cerrar</v-btn>
      </v-card-title>
      <v-card-text class="pt-2">
        <div class="inbox-filters" role="group" aria-label="Filtrar por prioridad">
          <v-btn v-for="filter in filters" :key="filter.value"
            :aria-pressed="priority === filter.value"
            :variant="priority === filter.value ? 'tonal' : 'text'"
            :color="priority === filter.value ? 'secondary' : undefined"
            size="small" @click="select(filter.value)">
            {{ filter.label }}
          </v-btn>
        </div>

        <p v-if="count !== null" class="text-body-2 text-medium-emphasis mt-2 mb-3" aria-live="polite">
          {{ count }} sin leer en total
        </p>
        <p v-if="loading" class="text-body-2 my-3" role="status">Cargando avisos…</p>
        <v-alert v-if="loadError" type="error" variant="tonal" density="compact" class="my-3">
          {{ loadError }}
          <v-btn size="small" variant="text" @click="load(retryPage)">Reintentar</v-btn>
        </v-alert>
        <v-alert v-if="actionError" type="error" variant="tonal" density="compact" class="my-3">
          {{ actionError }}
        </v-alert>

        <p v-if="!items.length && !loading && !loadError" class="text-body-2 my-5">
          {{ priority ? "Sin avisos de esta prioridad." : "Sin notificaciones." }}
        </p>

        <ul v-if="items.length" class="inbox-list">
          <li v-for="notice in items" :key="notice.id" class="inbox-item"
            :class="{ 'inbox-item--urgent': notice.priority === 'urgent' }">
            <div class="inbox-meta">
              <v-chip size="small" :color="priorities[notice.priority]?.color">
                {{ priorities[notice.priority]?.label }}
              </v-chip>
              <span class="text-caption">{{ notice.readAtMs === null ? "Sin leer" : "Leída" }}</span>
              <time class="text-caption text-medium-emphasis" :datetime="new Date(notice.createdAtMs).toISOString()">
                {{ dateFormat.format(notice.createdAtMs) }}
              </time>
            </div>
            <p class="text-body-2 font-weight-bold mt-2 mb-0">{{ notice.title }}</p>
            <p v-if="notice.caseCode" class="text-caption">{{ notice.caseCode }}</p>
            <p v-if="notice.requiresReview" class="text-caption mt-1 mb-0">
              {{ notice.reviewedAtMs ? "Revisada · " + dateFormat.format(notice.reviewedAtMs) : "Pendiente de revisión" }}
            </p>
            <div class="inbox-actions">
              <v-btn v-if="notice.canConfirmReview && !notice.reviewedAtMs" size="small"
                color="secondary" variant="tonal"
                :loading="busyId === notice.id && pendingAction === 'review'"
                :disabled="loading || Boolean(busyId)"
                @click="confirmReview(notice)">
                Confirmar revisión
              </v-btn>
              <v-btn v-if="notice.readAtMs === null" variant="text" size="small"
                :loading="busyId === notice.id && pendingAction === 'read'" :disabled="loading || Boolean(busyId)"
                @click="handleNotice(notice, false)">
                Marcar como leída
              </v-btn>
              <v-btn v-if="safePath(notice.actionPath)" variant="text" color="secondary" size="small"
                :loading="busyId === notice.id && pendingAction === 'open'" :disabled="loading || Boolean(busyId)"
                @click="handleNotice(notice, true)">
                {{ notice.actionPath === "/centro-de-casos" ? "Ir a mis casos" :
                  notice.actionPath === "/configuracion" ? "Ir a configuración" :
                  notice.actionPath === "/registro-emocional" ? "Ir al diario" : "Ir a sesiones" }}
              </v-btn>
            </div>
          </li>
        </ul>

        <v-btn v-if="cursor && !loadError" class="mt-3" variant="tonal" color="secondary"
          :disabled="loading || Boolean(busyId)" @click="load(true)">
          Cargar más avisos
        </v-btn>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { caseCenter34QA } from "@/services/caseCenter34Service";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { confirmNotificationCenterReview, listNotificationCenter, markNotificationCenterRead } from "@/services/notificationCenter30Service";

const props = defineProps({ mode: { type: String, required: true } });
const router = useRouter();
const open = ref(false);
const count = ref(null);
const items = ref([]);
const priority = ref("");
const cursor = ref(null);
const loading = ref(false);
const loadError = ref("");
const actionError = ref("");
const retryPage = ref(false);
const busyId = ref("");
const pendingAction = ref("");
let request = 0;
let mounted = true;

const priorities = {
  urgent: { label: "Urgente", color: "error" },
  important: { label: "Importante", color: "warning" },
  general: { label: "General", color: "secondary" },
};
const filters = [
  { value: "", label: "Todas" },
  ...Object.entries(priorities).map(([value, { label }]) => ({ value, label })),
];
const dateFormat = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima", dateStyle: "medium", timeStyle: "short",
});
const bellLabel = computed(() => count.value === null
  ? "Notificaciones" : `Notificaciones, ${count.value} sin leer`);

function safePath(path) {
  const sessions = props.mode === "patient" ? "/sesiones" : "/psicologo/sesiones";
  return path === sessions || path === "/configuracion" ||
    (props.mode === "patient" && path === "/registro-emocional") ||
    (caseCenter34QA && path === "/centro-de-casos");
}

async function load(append = false) {
  const token = ++request;
  loading.value = true;
  loadError.value = "";
  retryPage.value = append;
  try {
    const page = await listNotificationCenter(props.mode, {
      priority: priority.value, cursor: append ? cursor.value : null,
    });
    if (!mounted || token !== request) return;
    items.value = append ? [...items.value, ...page.items] : page.items;
    cursor.value = page.nextCursor;
    count.value = page.unreadCount;
  } catch {
    if (!mounted || token !== request) return;
    loadError.value = "No pudimos cargar las notificaciones.";
    if (!append) {
      items.value = [];
      cursor.value = null;
      count.value = null;
    }
  } finally {
    if (mounted && token === request) loading.value = false;
  }
}

function select(value) {
  if (value === priority.value || busyId.value) return;
  priority.value = value;
  items.value = [];
  cursor.value = null;
  actionError.value = "";
  load();
}

async function handleNotice(notice, navigate) {
  if (loading.value || busyId.value || (navigate && !safePath(notice.actionPath))) return;
  busyId.value = notice.id;
  pendingAction.value = navigate ? "open" : "read";
  actionError.value = "";
  try {
    if (notice.readAtMs === null) {
      const { readAtMs } = await markNotificationCenterRead(props.mode, notice.id);
      if (!mounted) return;
      notice.readAtMs = readAtMs;
      if (count.value !== null) count.value = Math.max(0, count.value - 1);
    }
    if (navigate && mounted) {
      await router.push(notice.actionPath);
      if (mounted) open.value = false;
    }
  } catch {
    if (mounted) actionError.value = "No pudimos completar la acción. Intenta de nuevo.";
  } finally {
    if (mounted) busyId.value = "";
  }
}

async function confirmReview(notice) {
  if (loading.value || busyId.value || !notice.canConfirmReview || notice.reviewedAtMs) return;
  busyId.value = notice.id;
  pendingAction.value = "review";
  actionError.value = "";
  try {
    const { reviewedAtMs } = await confirmNotificationCenterReview(props.mode, notice.id);
    if (mounted) {
      notice.reviewedAtMs = reviewedAtMs;
      notice.canConfirmReview = false;
    }
  } catch {
    if (mounted) actionError.value = "No pudimos confirmar la revisión. Intenta de nuevo.";
  } finally {
    if (mounted) busyId.value = "";
  }
}

watch(open, (isOpen) => {
  if (isOpen && !busyId.value) load();
});
onMounted(() => load());
onBeforeUnmount(() => {
  mounted = false;
  request++;
});
</script>

<style scoped>
.inbox-bell { color: rgb(var(--v-theme-text-primary)); width: 44px; height: 44px; }
.inbox-bell:focus-visible { outline: 2px solid rgb(var(--v-theme-secondary)); }
.inbox-card { min-width: 0; }
.inbox-heading, .inbox-meta, .inbox-filters, .inbox-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: .5rem;
}
.inbox-heading { justify-content: space-between; }
.inbox-list { display: grid; gap: .5rem; list-style: none; padding: 0; }
.inbox-item {
  border: 1px solid rgba(var(--v-theme-on-surface), .16);
  border-radius: 12px;
  padding: .75rem;
}
.inbox-item--urgent { border-inline-start: 4px solid rgb(var(--v-theme-error)); }
.inbox-actions { gap: .25rem; margin-top: .35rem; }
</style>
