<template>
  <section v-if="available" class="ai-draft mt-4 pa-4" aria-labelledby="ai-draft-title">
    <div class="d-flex align-center justify-space-between flex-wrap ga-2 mb-1">
      <h3 id="ai-draft-title" class="text-h6">Borrador privado</h3>
      <v-btn v-if="aiDraftBalance28QA && (opened || loadingConversation)"
        variant="text" size="small" @click="closeChat">Cerrar chat</v-btn>
    </div>
    <p class="text-body-2 mb-3">
      Conversación simulada con respuestas ficticias. Usa ejemplos de prueba.
      No es terapia ni un servicio de emergencia.
    </p>
    <TherapyAiDraftBalances v-if="draft?.balances || supportMessage"
      :balances="draft?.balances" :support-message="supportMessage" />
    <v-alert v-if="notice" type="info" variant="tonal" density="compact" class="mb-3" role="status">
      {{ notice }}
    </v-alert>
    <p v-if="busy && !quiet" class="text-body-2 mb-2" role="status">{{ busy }}</p>
    <v-btn v-if="!opened && draft?.state === 'empty'" color="secondary" variant="flat"
      :disabled="Boolean(busy)" @click="createDraft">Crear borrador</v-btn>
    <v-btn v-else-if="!opened && draft?.state === 'active'" color="secondary" variant="flat"
      :disabled="Boolean(busy)" @click="openDraft">Retomar borrador</v-btn>
    <v-btn v-else-if="!opened && !busy && !draft" variant="text" @click="refresh()">Reintentar</v-btn>

    <p v-if="draft?.state === 'active'" class="text-body-2 mt-2 mb-2">
        Disponible hasta el <time :datetime="new Date(draft.expiresAtMs).toISOString()">{{ formatDate.format(draft.expiresAtMs) }}</time>
        <span class="d-inline-block"> (hora de Lima)</span>.
    </p>
    <TherapyAiSummary v-if="showSummary && opened && draft?.state === 'active'"
      :therapy-id="therapyId" :draft-id="draft.draftId" :draft-version="draft.version"
      @back="returnFromSummary" @saved="summarySaved" @permission-changed="summaryDenied"
      @unavailable="summaryUnavailable" />
    <template v-else-if="opened && draft?.state === 'active'">
      <ol v-if="draft.turns.length" class="ai-draft__messages mb-4" aria-label="Conversación del borrador">
        <li v-for="(turn, index) in draft.turns" :key="index">
          <p class="font-weight-medium text-caption">Tú</p>
          <p class="ai-draft__message">{{ turn.text }}</p>
          <p class="font-weight-medium text-caption mt-2">Simulación</p>
          <p class="ai-draft__message ai-draft__message--answer">{{ turn.answer }}</p>
        </li>
      </ol>
      <form @submit.prevent="send">
        <div class="d-flex flex-wrap ga-2 mb-3" aria-label="Preguntas de prueba">
          <v-btn v-for="question in questions" :key="question" size="small" variant="tonal" type="button"
            :disabled="Boolean(busy)" class="ai-draft__chip" @click="message = question">{{ question }}</v-btn>
        </div>
        <v-textarea v-model="message" label="Mensaje de prueba" rows="2" auto-grow variant="outlined"
          :maxlength="1200" :disabled="Boolean(busy)" />
        <div class="d-flex flex-wrap ga-2">
          <v-btn type="submit" color="secondary" variant="flat"
            :disabled="Boolean(busy) || !message.trim()">Enviar y guardar en borrador</v-btn>
          <v-btn v-if="aiSummary28QA && summaryAvailable" type="button" variant="tonal" color="secondary"
            :disabled="Boolean(busy)" @click="showSummary = true">Terminar y preparar ficha</v-btn>
          <v-dialog v-model="confirmDiscard" max-width="440" aria-labelledby="ai-draft-discard">
            <template #activator="{ props }">
              <v-btn v-bind="props" variant="text" :disabled="Boolean(busy)">Descartar borrador</v-btn>
            </template>
            <v-card class="pa-4">
              <h3 id="ai-draft-discard" class="text-h6">¿Descartar el borrador?</h3>
              <p class="text-body-2 mt-2">Se quitarán los mensajes del borrador y no podrás retomarlos.</p>
              <v-card-actions class="px-0 flex-wrap">
                <v-btn variant="text" @click="confirmDiscard = false">Cancelar</v-btn>
                <v-btn color="error" variant="flat" @click="discard">Confirmar descarte</v-btn>
              </v-card-actions>
            </v-card>
          </v-dialog>
        </div>
      </form>
    </template>
  </section>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { createOperationId } from "@/services/citaService";
import TherapyAiDraftBalances from "@/components/Diary/TherapyAiDraftBalances.vue";
import TherapyAiSummary from "@/components/Diary/TherapyAiSummary.vue";
import { aiDraftBalance28QA, aiSummary28QA, manageAiDraft28 } from "@/services/therapyDiaryPrivacyService";

const props = defineProps({ therapyId: { type: String, required: true } });
const emit = defineEmits(["permission-changed", "summary-saved"]);
const available = ref(true);
const draft = ref(null);
const opened = ref(false);
const showSummary = ref(false);
const summaryAvailable = ref(true);
const message = ref("");
const busy = ref("");
const loadingConversation = ref(false);
const quiet = ref(false);
const notice = ref("");
const supportMessage = ref("");
const confirmDiscard = ref(false);
const questions = ["¿Cómo describo un día difícil?", "¿Qué emoción registré hoy?"];
const formatDate = new Intl.DateTimeFormat("es-PE", {
  dateStyle: "medium", timeStyle: "short", timeZone: "America/Lima",
});
let scope = 0;
let expiryTimer;
let pollTimer;

function call(action, options) {
  return manageAiDraft28(props.therapyId, action, options);
}

function resume() {
  return call("resume", aiDraftBalance28QA ? { withBalances: true } : undefined);
}

function balanceFeedback(error) {
  return {
    lumis_insufficient: "No quedan suficientes Lumis para este mensaje. El diario manual sigue disponible.",
    lumis_no_grant: "Esta terapia todavía no tiene una recarga de Lumis disponible.",
  }[error?.details?.reason];
}

function conceal({ clearMessage = true } = {}) {
  draft.value = null;
  opened.value = false;
  showSummary.value = false;
  confirmDiscard.value = false;
  if (clearMessage) message.value = "";
  clearTimeout(expiryTimer);
}

function apply(snapshot, show) {
  supportMessage.value = snapshot.balances?.supportMessage ?? "";
  if (snapshot.state === "active" && snapshot.expiresAtMs <= Date.now()) {
    notice.value = "Este borrador ya venció. Actualiza la vista para continuar.";
    return;
  }
  const visible = show && document.visibilityState !== "hidden";
  draft.value = visible || snapshot.state !== "active" ? snapshot : { ...snapshot, turns: [] };
  opened.value = visible && snapshot.state === "active";
  if (snapshot.state === "active") {
    expiryTimer = window.setTimeout(() => {
      ++scope;
      busy.value = "";
      loadingConversation.value = false;
      quiet.value = false;
      conceal();
      notice.value = "El borrador venció.";
      refresh(false, true, true);
    }, snapshot.expiresAtMs - Date.now());
  }
}

async function run(label, work, { show = false, background = false, keepNotice = false } = {}) {
  if (busy.value || !available.value) return;
  const token = ++scope;
  busy.value = label;
  loadingConversation.value = show;
  quiet.value = background;
  if (!keepNotice) notice.value = "";
  conceal({ clearMessage: !background });
  try {
    const { snapshot, feedback, reveal = show, clearMessage } = await work();
    if (token !== scope) return;
    if (clearMessage) message.value = "";
    if (feedback) notice.value = feedback;
    if (snapshot) apply(snapshot, reveal);
  } catch (error) {
    if (token !== scope) return;
    conceal();
    const feedback = balanceFeedback(error);
    if (feedback) {
      notice.value = feedback;
    } else if (["functions/failed-precondition", "functions/not-found"].includes(error?.code)) {
      available.value = false;
    } else if (["functions/permission-denied", "functions/unauthenticated"].includes(error?.code)) {
      available.value = false;
      emit("permission-changed");
    } else if (error?.code === "functions/aborted") {
      notice.value = "El borrador cambió. Actualiza la vista para volver a abrirlo.";
    } else if (error?.code === "functions/resource-exhausted") {
      notice.value = "Este borrador de prueba ya no admite más mensajes.";
    } else {
      notice.value = "No pudimos confirmar el cambio. Actualiza el borrador para comprobarlo.";
    }
  } finally {
    if (token === scope) {
      busy.value = "";
      loadingConversation.value = false;
      quiet.value = false;
    }
  }
}

function refresh(show = false, background = false, keepNotice = false) {
  const previous = draft.value;
  return run("Comprobando el borrador…", async () => {
    const snapshot = await resume();
    if (show && background &&
        (snapshot.draftId !== previous?.draftId || snapshot.version !== previous?.version)) {
      return { snapshot, reveal: false, clearMessage: true,
        feedback: "El borrador cambió. Vuelve a abrirlo para continuar." };
    }
    return { snapshot };
  }, { show, background, keepNotice });
}

function openDraft() {
  return refresh(true);
}

function closeChat() {
  ++scope;
  busy.value = "";
  loadingConversation.value = false;
  quiet.value = false;
  notice.value = "";
  conceal();
  refresh(false, true);
}

function createDraft() {
  if (busy.value || draft.value?.state !== "empty") return;
  const { generation, consentRevision } = draft.value;
  return run("Creando borrador…", async () => {
    const created = await call("create", { generation, consentRevision, operationId: createOperationId("ai-draft") });
    if (!aiDraftBalance28QA) return { snapshot: created };
    const snapshot = await resume();
    return { snapshot, reveal: snapshot.draftId === created.draftId };
  }, { show: true });
}

function send() {
  if (busy.value || !opened.value || !message.value.trim()) return;
  const { draftId, version } = draft.value;
  const text = message.value.trim();
  return run("Guardando el turno…", async () => {
    let result;
    try {
      result = await call("append", { draftId, version, text, operationId: createOperationId("ai-turn") });
    } catch (error) {
      const feedback = aiDraftBalance28QA && balanceFeedback(error);
      if (!feedback) throw error;
      const snapshot = await resume();
      return { snapshot, feedback, reveal: snapshot.draftId === draftId };
    }
    const snapshot = await resume();
    if (result.state === "support" && snapshot.draftId === draftId) {
      return { snapshot, feedback: result.message };
    }
    if (result.state !== "saved" || snapshot.draftId !== draftId) {
      return { snapshot, reveal: false, feedback: "La respuesta simulada no se guardó. Comprueba el borrador antes de continuar." };
    }
    return { snapshot, feedback: "Turno guardado en el borrador." };
  }, { show: true });
}

function discard() {
  if (busy.value || !draft.value) return;
  const { draftId, version } = draft.value;
  return run("Descartando borrador…", async () => {
    await call("discard", { draftId, version });
    return { snapshot: await resume(), feedback: "Borrador descartado." };
  });
}

function returnFromSummary(discarded = false) {
  showSummary.value = false;
  notice.value = discarded ? "Ficha descartada. Puedes continuar la conversación." : "";
  refresh(true, false, Boolean(discarded));
}

function summarySaved() {
  showSummary.value = false;
  emit("summary-saved");
  notice.value = "Ficha guardada. La ficha y la conversación siguen siendo privadas.";
  refresh(false, false, true);
}

function summaryUnavailable() {
  summaryAvailable.value = false;
  showSummary.value = false;
  notice.value = "La ficha no está disponible en esta sesión de prueba.";
  refresh(true, false, true);
}

function summaryDenied() {
  ++scope;
  conceal();
  emit("permission-changed");
}

function onVisibility() {
  if (document.visibilityState === "hidden") {
    if (busy.value || opened.value) {
      ++scope;
      busy.value = "";
      loadingConversation.value = false;
      quiet.value = false;
      conceal();
    }
  } else {
    refresh(false, true);
  }
}

onMounted(() => {
  refresh();
  document.addEventListener("visibilitychange", onVisibility);
  pollTimer = window.setInterval(() => {
    if (opened.value && !showSummary.value && document.visibilityState === "visible") {
      refresh(true, true);
    }
  }, 30_000);
});

onBeforeUnmount(() => {
  ++scope;
  clearInterval(pollTimer);
  document.removeEventListener("visibilitychange", onVisibility);
  conceal();
});
</script>

<style scoped>
.ai-draft { border: 1px solid rgb(var(--v-theme-secondary) / .2); border-radius: 12px; }
.ai-draft__messages { list-style: none; padding: 0; display: grid; gap: .8rem; }
.ai-draft__message {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  padding: .65rem .8rem;
  border-radius: 8px;
  background: rgb(var(--v-theme-surface));
}
.ai-draft__message--answer { background: rgb(var(--v-theme-secondary) / .08); }
.ai-draft__chip { height: auto; min-height: 36px; max-width: 100%; padding-block: .35rem; }
.ai-draft__chip :deep(.v-btn__content) { white-space: normal; }
</style>
