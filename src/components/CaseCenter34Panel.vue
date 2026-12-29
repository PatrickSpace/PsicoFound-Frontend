<template>
  <v-container class="pa-0 case-center">
    <header class="mb-4">
      <h1 class="text-h4 font-weight-bold">Centro de casos</h1>
      <p class="text-body-2 mt-2">Reporta un problema, por ejemplo si pagaste y no aparece tu sesión.</p>
      <p class="text-body-2">¿Quieres mejorar el calendario?
        <a href="https://forms.cloud.microsoft/r/MKi3L2rMPR" target="_blank" rel="noopener noreferrer">Enviar una sugerencia</a>.
      </p>
      <p class="text-body-2 mt-2">Entorno de prueba. Usa únicamente datos ficticios.</p>
    </header>
    <v-alert v-if="receiptCode && screen === 'detail'" type="success" variant="tonal" class="mb-4" role="status">Recibimos tu caso {{ receiptCode }}.</v-alert>
    <v-alert v-if="error" type="error" variant="tonal" class="mb-4">{{ error }}</v-alert>
    <v-progress-linear v-if="busy" indeterminate aria-label="Cargando casos" />

    <v-card v-if="screen === 'list'" variant="outlined">
      <v-card-title class="d-flex flex-wrap align-center ga-2">
        <h2 class="text-h6">Mis casos</h2>
        <v-spacer />
        <v-btn :disabled="busy" variant="text" @click="loadList()">Actualizar</v-btn>
        <v-btn :disabled="busy" color="primary" @click="show('create')">Nuevo caso</v-btn>
      </v-card-title>
      <v-card-text>
        <p v-if="!busy && !error && !items.length" role="status">Aún no tienes casos.</p>
        <v-list v-else density="comfortable">
          <v-list-item
            v-for="item in items" :key="item.id" :title="categories[item.category]?.label"
            :disabled="busy"
            @click="open(item.id)"
          >
            <template #subtitle>
              <span>{{ item.code }} · {{ states[item.status] || item.status }} · {{ date(item.createdAtMs) }}</span>
              <span v-if="item.estimatedDeadline" class="d-block">{{ estimateText(item.estimatedDeadline) }}</span>
            </template>
          </v-list-item>
        </v-list>
        <p v-if="items.some(item => item.estimatedDeadline)" class="text-caption mt-2">
          Los plazos son estimaciones y no limitan tus derechos.
        </p>
        <v-btn v-if="next" :disabled="busy" variant="text" @click="loadList(next)">Cargar más casos</v-btn>
      </v-card-text>
    </v-card>

    <v-card v-else-if="screen === 'create'" variant="outlined">
      <v-card-title><h2 class="text-h6">Nuevo caso</h2></v-card-title>
      <v-card-text>
        <form @submit.prevent="create">
          <v-select v-model="category" :items="availableCategories" label="Categoría"
            variant="outlined" :disabled="busy" @update:model-value="referenceId = ''" />
          <v-text-field v-if="categoryInfo.reference" v-model="referenceId" :label="categoryInfo.reference"
            :hint="category === 'support' ? 'Opcional. Usa el código de una solicitud de soporte propia.' : 'Usa el identificador exacto de un registro propio.'" persistent-hint
            maxlength="200" variant="outlined" :disabled="busy" />
          <p v-if="category === 'external_solicitation'" class="mb-3">
            Reporta una invitación activa durante tu terapia. Si el origen no está registrado, se revisará en este caso.
            Tú conservas la libertad de elegir profesional.
          </p>
          <v-textarea v-model="openingBody" label="Describe el caso" counter="600" maxlength="600"
            variant="outlined" :disabled="busy" />
          <v-checkbox v-model="openingAck" :label="notice" :disabled="busy" />
          <div class="d-flex flex-wrap ga-2">
            <v-btn :disabled="busy" variant="text" @click="show('list')">Cancelar</v-btn>
            <v-btn type="submit" color="primary" :loading="busy" :disabled="!canCreate">Crear caso</v-btn>
          </div>
        </form>
      </v-card-text>
    </v-card>

    <v-card v-else-if="detail" variant="outlined">
      <v-card-title><h2 class="text-h6">{{ categories[detail.category]?.label }}</h2></v-card-title>
      <v-card-text>
        <p class="mb-2"><strong>{{ detail.code }}</strong> · {{ states[detail.status] }}</p>
        <p class="mb-2">Recibido el {{ date(detail.createdAtMs) }}.</p>
        <p v-if="detail.estimatedDeadline" class="mb-2">{{ estimateText(detail.estimatedDeadline) }}
          Es una estimación y no limita tus derechos.</p>
        <p class="mb-2">Responsable operativo: equipo de soporte.</p>
        <p class="mb-2">{{ detail.status === "waiting_requester" ? "Necesitamos tu respuesta para continuar." : ["received", "in_review"].includes(detail.status) ? "El equipo revisa tu caso. Puedes enviar más información." : "Revisa la resolución y las opciones disponibles abajo." }}</p>
        <p v-if="detail.reference" class="case-text mb-3">Referencia {{ detail.reference.id }}</p>
        <div class="d-flex flex-wrap ga-2 mb-4">
          <v-btn :disabled="busy" variant="text" @click="show('list'); loadList()">Volver a mis casos</v-btn>
          <v-btn :disabled="busy" variant="text" @click="open(detail.id)">Actualizar historial</v-btn>
        </div>
        <div v-if="detail.continuation" class="d-flex flex-wrap ga-2 mb-3">
          <v-btn v-if="detail.continuation.previous" :disabled="busy" variant="text"
            @click="open(detail.continuation.previous.id)">Caso anterior {{ detail.continuation.previous.code }}</v-btn>
          <v-btn v-if="detail.continuation.next" :disabled="busy" variant="text"
            @click="open(detail.continuation.next.id)">Caso de seguimiento {{ detail.continuation.next.code }}</v-btn>
        </div>
        <p v-if="detail.conduct?.responseUntilMs" class="mb-3">
          Plazo de respuesta: {{ limaDate(detail.conduct.responseUntilMs) }} (Lima).
          {{ detail.conduct.responded ? "Respuesta registrada." : "" }}
        </p>
        <p v-else-if="detail.conduct?.noticeRequested && props.mode === 'psychologist'" class="mb-3">
          La notificación está pendiente de acreditación.
          {{ detail.conduct.responded ? "Tu respuesta está registrada." : "Puedes responder desde ahora." }}
        </p>
        <h3 class="text-subtitle-1 font-weight-bold">Historial</h3>
        <ol class="pl-4 mb-4">
          <li v-for="event in detail.events" :key="event.version" class="mb-3">
            <p><strong>{{ speakers[event.speaker] }}</strong>
              · <time :datetime="new Date(event.atMs).toISOString()">{{ date(event.atMs) }}</time></p>
            <p v-if="event.type === 'reopened'" class="text-caption">Caso reabierto</p>
            <p v-if="event.body" class="case-text">{{ event.body }}</p>
            <p v-else>Estado: {{ states[event.status] }}</p>
          </li>
        </ol>
        <v-btn v-if="detail.nextVersion" :disabled="busy" variant="text" class="mb-4"
          @click="open(detail.id, detail.nextVersion)">Cargar más historial</v-btn>
        <form v-if="canReply || continuationAction" @submit.prevent="reply">
          <p v-if="continuationAction === 'reopen'" class="mb-3">
            Si el problema continúa, puedes pedir la reapertura hasta el {{ date(detail.continuation.deadlineAtMs) }}.
          </p>
          <p v-else-if="continuationAction === 'followup'" class="mb-3">
            Puedes continuar en un nuevo caso vinculado. El historial anterior se conserva.
          </p>
          <v-textarea v-model="replyBody" label="Mensaje" counter="600" maxlength="600"
            variant="outlined" :disabled="busy" />
          <v-checkbox v-model="replyAck" :label="notice" :disabled="busy" />
          <v-btn type="submit" color="primary" :loading="busy"
            :disabled="!replyBody.trim() || !replyAck">{{ replyLabel }}</v-btn>
        </form>
        <p v-else>Este caso ya no admite mensajes.</p>
      </v-card-text>
    </v-card>
  </v-container>
</template>

<script setup>
import { computed, onMounted, ref } from "vue";
import { formalization37QA } from "@/services/formalization37Service";
import { callCaseCenter34 } from "@/services/caseCenter34Service";

const props = defineProps({ mode: { type: String, required: true } });
const categories = {
  support: { label: "Soporte", kind: "support", reference: "Referencia de soporte (opcional)" },
  attendance: { label: "Asistencia a una cita", kind: "appointment", reference: "Identificador de cita" },
  payment: { label: "Pago", kind: "payment", reference: "Identificador de pago", mode: "patient" },
  privacy: { label: "Privacidad", kind: "request", reference: "Código de solicitud de privacidad" },
  settlement: { label: "Liquidación", kind: "settlement", reference: "Identificador de liquidación", mode: "psychologist" },
  ...(formalization37QA ? { external_solicitation: { label: "Captación activa externa", kind: "therapy", reference: "Identificador de terapia", mode: "patient" } } : {}),
};
const states = {
  received: "Recibido", in_review: "En revisión", waiting_requester: "Esperando tu respuesta",
  resolved: "Resuelto", closed: "Cerrado",
};
const speakers = { admin: "Soporte", requester: "Solicitante", respondent: "Profesional" };
const notice = "Confirmo que el texto no contiene datos clínicos, secretos ni datos de pago.";
const limaDate = (at) => new Intl.DateTimeFormat("es-PE", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Lima",
}).format(at);
const date = (at) => new Intl.DateTimeFormat("es-PE", { dateStyle: "short", timeStyle: "short" }).format(at);
function estimateText(estimate) {
  const labels = { on_track: "En plazo", due_soon: "Próximo a vencer",
    overdue: "Plazo estimado vencido", completed: "Caso finalizado" };
  return `Plazo estimado: ${limaDate(estimate.dueAtMs)} (Lima). ${labels[estimate.status] || ""}`;
}
const screen = ref("list");
const category = ref("support");
const referenceId = ref("");
const openingBody = ref("");
const openingAck = ref(false);
const replyBody = ref("");
const replyAck = ref(false);
const items = ref([]);
const next = ref(null);
const detail = ref(null);
const receiptCode = ref("");
const error = ref("");
const busy = ref(false);
const pending = {};
const availableCategories = Object.entries(categories)
  .filter(([, item]) => !item.mode || item.mode === props.mode)
  .map(([value, item]) => ({ title: item.label, value }));
const categoryInfo = computed(() => categories[category.value]);
const canCreate = computed(() => openingAck.value && openingBody.value.trim() &&
  (category.value === "support" && !referenceId.value.trim() || /^[\w-]{1,200}$/.test(referenceId.value.trim())));
const continuationAction = computed(() => detail.value?.continuation?.action);
const replyLabel = computed(() => ({
  reopen: "Reabrir caso", followup: "Crear caso de seguimiento",
}[continuationAction.value] || "Enviar mensaje"));
const canReply = computed(() => props.mode === "psychologist" && detail.value?.conduct
  ? detail.value.conduct.canRespond
  : ["received", "in_review", "waiting_requester"].includes(detail.value?.status));

const call = (action, data) => callCaseCenter34(props.mode, action, data);

function show(nextScreen) {
  error.value = "";
  screen.value = nextScreen;
  if (nextScreen === "list") {
    detail.value = null;
    receiptCode.value = "";
    replyBody.value = "";
    replyAck.value = false;
  }
}

async function run(work, fallback) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await work();
  } catch (failure) {
    error.value = {
      "functions/permission-denied": "Este caso o referencia no está disponible para tu perfil.",
      "functions/invalid-argument": "Revisa la referencia y envía solo texto sin enlaces ni datos sensibles.",
      "functions/failed-precondition": "La acción no está disponible. Actualiza el caso e inténtalo de nuevo.",
    }[failure.code] || fallback;
  } finally {
    busy.value = false;
  }
}

function loadList(after) {
  return run(async () => {
    const result = await call("list", { after });
    items.value = after ? [...items.value, ...result.items] : result.items;
    next.value = result.next;
  }, "No pudimos cargar los casos.");
}

async function read(id, afterVersion) {
  const result = await call("get", { caseId: id, afterVersion });
  if (afterVersion) result.events = [...detail.value.events, ...result.events];
  detail.value = result;
  show("detail");
}

function open(id, afterVersion) {
  return run(async () => {
    if (detail.value && id !== detail.value.id) {
      replyBody.value = "";
      replyAck.value = false;
    }
    await read(id, afterVersion);
  }, "No pudimos cargar el historial.");
}

async function send(action, data) {
  const key = JSON.stringify(data);
  if (pending[action]?.key !== key) pending[action] = { key, requestId: crypto.randomUUID() };
  const result = await call(action, { ...data, acknowledged: true, requestId: pending[action].requestId });
  delete pending[action];
  return result;
}

function create() {
  if (!canCreate.value) return;
  return run(async () => {
    const id = referenceId.value.trim();
    const row = await send("create", { category: category.value, body: openingBody.value.trim(),
      ...(id ? { reference: { id, kind: categoryInfo.value.kind } } : {}) });
    openingBody.value = "";
    openingAck.value = false;
    referenceId.value = "";
    category.value = "support";
    receiptCode.value = row.code;
    detail.value = { ...row, events: [] };
    show("detail");
    await read(row.id);
  }, "No pudimos completar la solicitud. Inténtalo de nuevo.");
}

function reply() {
  const body = replyBody.value.trim();
  if (!body || !replyAck.value || !(canReply.value || continuationAction.value)) return;
  return run(async () => {
    const { id, version } = detail.value;
    const action = continuationAction.value;
    if (action) {
      const result = await send(action, { caseId: id, expectedVersion: version, body });
      replyBody.value = "";
      replyAck.value = false;
      await read(result.caseId);
      return;
    }
    await send("message", { caseId: id, body });
    replyBody.value = "";
    replyAck.value = false;
    const result = await call("get", { caseId: id, afterVersion: detail.value.events.at(-1)?.version });
    detail.value = { ...result, events: [...detail.value.events, ...result.events] };
  }, "No pudimos completar la solicitud. Actualiza el historial antes de volver a enviar.");
}

onMounted(() => loadList());
</script>

<style scoped>
.case-center { max-width: 760px; }
.case-text { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
