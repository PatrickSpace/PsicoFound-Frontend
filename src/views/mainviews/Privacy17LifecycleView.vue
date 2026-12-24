<template>
  <LayoutDefault layout>
    <v-container class="pa-0">
      <h1 class="text-h4 mb-4">Cuenta y privacidad</h1>
      <v-progress-linear v-if="loading" indeterminate />
      <v-alert v-if="error" type="error" role="alert" class="mb-4">{{ error }}</v-alert>
      <v-btn v-if="error && !loading" variant="text" @click="load">Actualizar estado</v-btn>
      <template v-if="profile">
        <v-alert v-if="profile.status === 'suspended'" type="info" class="mb-4">
          Tu perfil paciente está en baja reversible. El historial se conserva.
        </v-alert>
        <template v-if="profile.status === 'deletion_requested'">
          <p role="status">Solicitud en revisión · {{ profile.receipt.code }}</p>
          <p>{{ formatTherapyDate(profile.receipt.submittedAt) }}</p>
          <v-btn variant="tonal" :loading="working" @click="execute('withdraw')">Retirar solicitud</v-btn>
          <p class="my-3">Las citas canceladas y las devoluciones procesadas se conservan.</p>
        </template>
        <template v-else>
          <div class="d-flex flex-wrap ga-3 mb-4">
            <v-btn v-if="profile.status === 'active'" variant="tonal" :loading="working"
              @click="begin('suspend')">Dar de baja mi perfil paciente</v-btn>
            <v-btn v-else variant="tonal" :loading="working" @click="execute('reactivate')">Reactivar mi perfil paciente</v-btn>
            <v-btn variant="text" :disabled="working" @click="begin('request_deletion')">Solicitar eliminación</v-btn>
            <v-btn v-if="target && profile.status === 'active'" variant="text" :disabled="working"
              @click="begin('block')">Revisar bloqueo de {{ target.terapeutaNombre || 'profesional' }}</v-btn>
          </div>
          <section v-if="profile.blocked.length">
            <h2 class="text-h6">Profesionales bloqueados</h2>
            <v-list>
              <v-list-item v-for="professional in profile.blocked" :key="professional.id" :title="professional.name">
                <template #append>
                  <v-btn variant="text" :disabled="working" @click="execute('unblock', { therapistId: professional.id })">
                    Desbloquear
                  </v-btn>
                </template>
              </v-list-item>
            </v-list>
          </section>
          <template v-if="profile.status === 'active' && profile.recommendationAvailable">
            <v-btn to="/elegirterapeuta" variant="text">Ver nuevas recomendaciones</v-btn>
            <v-btn to="/encuesta" variant="text">Actualizar mi encuesta</v-btn>
          </template>
          <v-card v-for="offer in profile.eligibleCases" :key="offer.id" variant="outlined" class="my-3">
            <v-card-title>Compensación elegible {{ money(offer.amountMinor) }}</v-card-title>
            <v-card-actions class="flex-wrap">
              <v-btn :disabled="working" @click="choose(offer.id, 'credit')">Usar como saldo</v-btn>
              <v-btn :disabled="working" @click="choose(offer.id, 'original')">Pedir devolución al origen</v-btn>
            </v-card-actions>
          </v-card>
        </template>
        <v-list v-if="profile.refunds.length">
          <h3 class="text-subtitle-2 pa-3">Devoluciones simuladas</h3>
          <v-list-item v-for="refund in profile.refunds" :key="refund.caseCode"
            :title="refund.amountMinor === null ? 'Importe en revisión' : money(refund.amountMinor)" :subtitle="refund.status === 'reviewed_unverifiable'
              ? 'Revisión manual registrada. El origen sigue sin verificar y el saldo sigue retenido.'
              : 'Saldo retenido para verificar el pago de origen'" />
        </v-list>
      </template>
      <form class="mt-6" @submit.prevent="sendSupport">
        <v-textarea v-model.trim="supportMessage" label="Mensaje para soporte" maxlength="2000" rows="2" />
        <v-btn type="submit" variant="text" :loading="sendingSupport" :disabled="!supportMessage">Contactar a soporte</v-btn>
        <p v-if="supportNotice" role="status">{{ supportNotice }}</p>
      </form>
      <v-dialog :model-value="Boolean(choice)" max-width="420" @update:model-value="choice = null">
        <v-card title="¿Confirmar la compensación?">
          <v-card-text>{{ choice?.choice === 'credit' ? 'El importe se añadirá al saldo reutilizable en QA.' : 'Admin revisará la devolución simulada al pago de origen.' }}</v-card-text>
          <v-card-actions>
            <v-btn @click="choice = null">Volver</v-btn>
            <v-btn :loading="working" @click="confirmChoice">Confirmar</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
      <v-dialog v-model="dialog" max-width="580" :persistent="working">
        <v-card title="Revisa las consecuencias" v-if="preview">
          <v-card-text>
            <p class="mb-3">{{ preview.closing }} terapias se cerrarán · {{ preview.lines.length }} citas futuras se cancelarán.</p>
            <v-list v-if="preview.lines.length">
              <v-list-item v-for="line in preview.lines" :key="line.appointmentId" :title="formatTherapyDate(line.startsAt)"
                :subtitle="line.status === 'review_required' ? 'Penalidad ' + money(line.penaltyMinor) + ' · devolución elegible ' + money(line.refundMinor) :
                  line.status === 'payment_unverifiable' ? 'Pago pendiente de verificación' : 'Sin cobro registrado'" />
            </v-list>
            <p v-if="intent !== 'block'" class="mb-3">Saldo disponible {{ preview.balance === null ? 'En revisión' : money(preview.balance) }}.</p>
            <v-select v-if="intent === 'suspend'" v-model="walletChoice" label="Saldo disponible"
              :items="[{ title: 'Conservar para mi reactivación', value: 'retain' },
                { title: 'Solicitar devolución', value: 'refund' }]" />
            <template v-if="intent === 'request_deletion'">
              <v-select v-model="scope" label="Alcance de la solicitud"
                :items="[{ title: 'Solo mi perfil paciente', value: 'patient' },
                  { title: 'Cuenta completa, con revisión de obligaciones profesionales', value: 'whole_account' }]" />
              <p class="mb-3">La solicitud se registra para revisión. El saldo disponible pasa a revisión de devolución.</p>
              <v-text-field v-if="passwordAccount" v-model="password" label="Confirma tu contraseña"
                type="password" autocomplete="current-password" />
              <p v-else>Se abrirá una ventana para verificar tu identidad.</p>
            </template>
            <v-alert v-if="error" type="error" role="alert">{{ error }}</v-alert>
          </v-card-text>
          <v-card-actions class="flex-wrap">
            <v-btn :disabled="working" @click="dialog = false">Volver</v-btn>
            <v-btn color="secondary" variant="tonal" :loading="working"
              :disabled="intent === 'request_deletion' && passwordAccount && !password"
              @click="confirm">Confirmar</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </v-container>
  </LayoutDefault>
</template>

<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { EmailAuthProvider, GoogleAuthProvider, reauthenticateWithCredential, reauthenticateWithPopup } from "firebase/auth";
import { auth } from "@/plugins/Firebase/firebase";
import LayoutDefault from "@/components/Layout/Layoutmain.vue";
import { createFeedback } from "@/services/feedbackService";
import { callFollowup } from "@/services/followupService";
import { getTherapyByIdForPatient } from "@/services/terapiaService";
import { formatTherapyDate } from "@/utils/therapyContext";

const route = useRoute();
const profile = ref(null);
const target = ref(null);
const loading = ref(false);
const working = ref(false);
const error = ref("");
const preview = ref(null);
const dialog = ref(false);
const intent = ref("");
const password = ref("");
const walletChoice = ref("retain");
const scope = ref("patient");
const passwordAccount = computed(() => auth.currentUser?.providerData?.some((provider) => provider.providerId === "password"));
const pen = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" });
const money = (amount) => pen.format(amount / 100);
const call = (action, options = {}) => callFollowup("managePrivacy17Profile", { action, ...options });
let operationId = "";
const choice = ref(null);
function choose(caseId, option) {
  choice.value = { caseId, choice: option };
}
async function confirmChoice() {
  if (!choice.value) return;
  await execute("choose_compensation", { ...choice.value, confirm: true });
  choice.value = null;
}
const supportMessage = ref("");
const supportNotice = ref("");
const sendingSupport = ref(false);

async function sendSupport() {
  sendingSupport.value = true;
  try {
    await createFeedback({ categoria: "comentario", mensajeObservacion: supportMessage.value });
    supportMessage.value = "";
    supportNotice.value = "Tu mensaje está en revisión.";
  } catch {
    supportNotice.value = "No pudimos enviar el mensaje a soporte.";
  } finally {
    sendingSupport.value = false;
  }
}

onMounted(load);
watch(dialog, (open) => { if (!open) password.value = ""; });

async function load() {
  error.value = "";
  loading.value = true;
  try {
    profile.value = await call("status");
    if (profile.value.status === "active" && typeof route.query.therapyId === "string") {
      target.value = await getTherapyByIdForPatient(route.query.therapyId, auth.currentUser?.uid);
    }
  } catch {
    error.value = "No pudimos consultar la configuración de privacidad.";
  } finally {
    loading.value = false;
  }
}

function selectionOptions() {
  return { intent: intent.value, ...(intent.value === "block" ? { therapistId: target.value?.terapeutaId } : {}) };
}

async function begin(next) {
  error.value = "";
  working.value = true;
  intent.value = next;
  operationId = crypto.randomUUID();
  try {
    preview.value = await call("preview", selectionOptions());
    dialog.value = true;
  } catch (cause) {
    error.value = cause.message;
  } finally {
    working.value = false;
  }
}

async function confirm() {
  if (working.value) return;
  working.value = true;
  error.value = "";
  try {
    if (intent.value === "request_deletion") {
      const user = auth.currentUser;
      if (passwordAccount.value) {
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password.value));
      } else {
        await reauthenticateWithPopup(user, new GoogleAuthProvider());
      }
      await user.getIdToken(true);
    }
    await call("confirm", {
      ...selectionOptions(), requestId: operationId, confirm: true, quoteId: preview.value.quoteId,
      ...(intent.value === "request_deletion" ? { scope: scope.value } : {}),
      ...(intent.value === "suspend" ? { walletChoice: walletChoice.value } : {}),
    });
    dialog.value = false;
    target.value = null;
    await load();
  } catch (cause) {
    error.value = cause.code?.startsWith("auth/") ? "No pudimos verificar tu identidad." : cause.message;
  } finally {
    password.value = "";
    working.value = false;
  }
}

async function execute(action, options) {
  if (working.value) return;
  working.value = true;
  error.value = "";
  try {
    await call(action, options);
    await load();
  } catch (cause) {
    error.value = cause.message;
  } finally {
    working.value = false;
  }
}
</script>
