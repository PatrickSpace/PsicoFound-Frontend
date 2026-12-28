<template>
  <main class="mx-auto py-8 px-4 book">
    <h1 class="text-h4 mb-3">Libro de Reclamaciones QA</h1>
    <p class="mb-4">Simulación independiente del Centro de casos. Usa solo datos ficticios y evita incluir información clínica o de pago.</p>
    <p class="mb-4">Proveedor ficticio Lurems QA · QA-RUC · Domicilio ficticio QA.</p>
    <p class="mb-4">El plazo de referencia es de 15 días hábiles. Esta prueba requiere un calendario QA validado para calcular una fecha.</p>
    <v-alert v-if="error" type="error" variant="tonal" class="mb-4">{{ error }}</v-alert>
    <v-card v-if="receipt" variant="outlined" class="pa-4" role="status">
      <h2 class="text-h6">Constancia QA · Hoja {{ receipt.number }}</h2>
      <p>Código {{ receipt.code }}</p>
      <p>Fecha de recepción {{ receipt.receivedDate }} (Lima)</p>
      <p>{{ receipt.deadline.date ? 'Fecha referencial QA ' + receipt.deadline.date : 'Calendario pendiente de validación.' }}</p>
      <v-btn class="mt-3" variant="tonal" @click="download">Descargar constancia</v-btn>
    </v-card>

    <v-form v-else @submit.prevent="submit">
      <v-select v-model="form.kind" :items="kindOptions" label="Tipo de hoja" :disabled="busy" />
      <h2 class="text-h6 mb-2">Datos del consumidor</h2>
      <v-text-field v-model="form.name" label="Nombre completo ficticio" required maxlength="120" :disabled="busy" />
      <v-select v-model="form.documentType" :items="['DNI', 'CE', 'Pasaporte', 'Otro']" label="Tipo de documento" :disabled="busy" />
      <v-text-field v-model="form.documentId" label="Número de documento ficticio" placeholder="QA-DEMO" required maxlength="28" :disabled="busy" />
      <v-text-field v-model="form.address" label="Domicilio ficticio" required maxlength="220" :disabled="busy" />
      <v-text-field v-model="form.phone" label="Teléfono ficticio" placeholder="000000000" required maxlength="9" :disabled="busy" />
      <v-text-field v-model="form.email" label="Correo ficticio" placeholder="persona@example.test" required type="email" maxlength="120" :disabled="busy" />
      <v-checkbox v-model="form.minor" label="Consumidor menor de edad (simulado)" :disabled="busy" />
      <v-text-field v-if="form.minor" v-model="form.representative" label="Nombre ficticio del padre, madre o representante"
        required maxlength="160" :disabled="busy" />

      <h2 class="text-h6 mb-2">Producto o servicio</h2>
      <v-select v-model="form.itemType" :items="itemOptions" label="Tipo de consumo" :disabled="busy" />
      <v-text-field v-model="form.itemDescription" label="Descripción del producto o servicio" required maxlength="240" :disabled="busy" />
      <v-text-field v-model="amount" label="Monto indicado en soles (opcional)" type="number"
        min="0" max="1000000" step="0.01" :disabled="busy" />
      <h2 class="text-h6 mb-2">Detalle y pedido</h2>
      <v-textarea v-model="form.description" label="Detalle de la queja o reclamo" required maxlength="1500" :disabled="busy" />
      <v-textarea v-model="form.request" label="Pedido del consumidor" required maxlength="700" :disabled="busy" />
      <v-select v-model="form.responseChannel" :items="channelOptions" label="Canal de respuesta solicitado"
        hint="En QA no se envían correos ni cartas." persistent-hint :disabled="busy" />
      <v-checkbox v-model="acknowledged" label="Confirmo que usé datos ficticios y omití información clínica o de pago" :disabled="busy" />
      <v-btn color="primary" type="submit" :loading="busy" :disabled="!acknowledged">Registrar hoja QA</v-btn>
    </v-form>
  </main>
</template>

<script setup>
import { reactive, ref } from "vue";
import { submitComplaintBook35 } from "@/services/complaintBook35Service";
const kindOptions = [{ title: "Reclamo", value: "reclamo" }, { title: "Queja", value: "queja" }];
const itemOptions = [{ title: "Servicio", value: "servicio" }, { title: "Producto", value: "producto" }];
const channelOptions = [{ title: "Correo", value: "correo" }, { title: "Carta", value: "carta" }];
const form = reactive({
  kind: "reclamo", name: "", documentType: "DNI", documentId: "", address: "", phone: "", email: "",
  minor: false, representative: "", itemType: "servicio", itemDescription: "", description: "",
  request: "", responseChannel: "correo",
});
const amount = ref("");
const acknowledged = ref(false);
const receipt = ref(null);
const busy = ref(false);
const error = ref("");
let attempt;

async function submit() {
  if (!acknowledged.value || busy.value || receipt.value) return;
  busy.value = true;
  error.value = "";
  const report = { ...form, amountMinor: amount.value === "" ? null : Math.round(Number(amount.value) * 100) };
  const snapshot = JSON.stringify(report);
  if (attempt?.snapshot !== snapshot) attempt = { id: crypto.randomUUID(), snapshot };
  try {
    receipt.value = await submitComplaintBook35(attempt.id, report);
  } catch (failure) {
    error.value = failure.code === "functions/invalid-argument" ?
      "Revisa los campos. Usa documento QA-, teléfono que empieza con 000 y correo .test." :
      "No pudimos confirmar la hoja. Reintenta con los mismos datos para evitar duplicados.";
  } finally {
    busy.value = false;
  }
}
function download() {
  const { number, code, receivedDate, provider } = receipt.value;
  const saved = receipt.value.form;
  const text = ["Constancia de prueba QA", `Hoja ${number} · ${code}`,
    `Recepción ${receivedDate} (Lima)`, provider.name, provider.taxId, provider.address,
    `Tipo de hoja: ${saved.kind}`, `Nombre: ${saved.name}`, `Documento: ${saved.documentType} ${saved.documentId}`,
    `Domicilio: ${saved.address}`, `Teléfono: ${saved.phone}`, `Correo: ${saved.email}`,
    `Representante: ${saved.representative || "No aplica"}`,
    `Producto o servicio: ${saved.itemType} · ${saved.itemDescription}`,
    `Monto: ${saved.amountMinor === null ? "No indicado" : (saved.amountMinor / 100).toFixed(2) + " PEN"}`,
    `Detalle: ${saved.description}`, `Pedido: ${saved.request}`, `Canal solicitado: ${saved.responseChannel}`,
    `Fecha referencial QA: ${receipt.value.deadline.date || "Calendario pendiente"}`,
  ].join("\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${code}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
</script>

<style scoped>
.book { max-width: 680px; }
</style>
