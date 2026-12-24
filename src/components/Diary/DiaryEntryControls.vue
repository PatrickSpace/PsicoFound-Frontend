<template>
  <v-btn v-if="canShare || canNote" size="small" variant="text" @click="open">
    {{ canNote ? "Nota privada" : "Elegir qué compartir" }}
  </v-btn>
  <v-dialog v-model="dialog" :persistent="saving" max-width="520">
    <v-card :title="canNote ? 'Nota privada' : 'Campos de este registro'">
      <v-card-text>
        <v-progress-linear v-if="loading" indeterminate />
        <v-alert v-if="error" type="error">{{ error }}</v-alert>
        <template v-if="canNote">
          <p class="text-body-2 mb-3">Solo tú puedes consultar esta nota desde el registro autorizado. Escribe tus observaciones con tus propias palabras.</p>
          <v-textarea v-model="note" label="Nota para preparar la sesión"
            variant="outlined" maxlength="2000" counter :disabled="loading || saving || failed" />
        </template>
        <template v-else>
          <p class="text-body-2 mb-3">El profesional solo verá lo que elijas mientras el permiso de compartir de la terapia esté vigente.</p>
          <v-checkbox v-for="field in fields" :key="field.id"
            v-model="selected" :value="field.id" :label="field.label"
            hide-details :disabled="saving" />
        </template>
      </v-card-text>
      <v-card-actions>
        <v-btn :disabled="saving" @click="dialog = false">Cancelar</v-btn>
        <v-btn color="secondary" :loading="saving"
          :disabled="loading || failed || (canNote && !note.trim())"
          @click="save">Guardar {{ canNote ? "nota" : "permiso" }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
  <span v-if="saved" role="status" class="text-body-2">{{ saved }}</span>
</template>

<script setup>
import { ref } from "vue";
import { manageDiaryEvolution } from "@/services/therapyDiaryPrivacyService";

const props = defineProps({
  entry: { type: Object, required: true },
  therapyId: { type: String, required: true },
  canShare: Boolean,
  canNote: Boolean,
});
const emit = defineEmits(["changed"]);
const fields = [
  { id: "emotions", label: "Emociones e intensidades" },
  { id: "note", label: "Contexto escrito" },
  { id: "energy", label: "Energía" },
  { id: "sleepQuality", label: "Sueño" },
  { id: "tags", label: "Etiquetas" },
];
const selected = ref([]);
const dialog = ref(false);
const saving = ref(false);
const loading = ref(false);
const failed = ref(false);
const error = ref("");
const note = ref("");
const saved = ref("");
let revision = 0;
const call = (action, data = {}) => manageDiaryEvolution(props.therapyId, action, {
  entryId: props.entry.id, kind: props.entry.kind, ...data,
});

async function open() {
  dialog.value = true;
  error.value = "";
  failed.value = false;
  saved.value = "";
  note.value = "";
  if (props.canShare) {
    selected.value = [...(props.entry.sharedDiaryFields || [])];
    return;
  }

  loading.value = true;
  try {
    const result = await call("get_note");
    note.value = result.note;
    revision = result.revision;
  } catch {
    error.value = "La nota solo está disponible mientras el registro siga autorizado.";
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

async function save() {
  saving.value = true;
  error.value = "";
  try {
    if (props.canNote) {
      await call("save_note", {
        note: note.value, revision, entryVersion: props.entry.version,
        permissionRevision: props.entry.permissionRevision,
        sharingRevision: props.entry.sharingRevision,
      });
      saved.value = "Nota guardada.";
    } else {
      await call("share_fields", {
        fields: selected.value, revision: props.entry.sharingRevision || 0,
      });
      emit("changed");
    }
    dialog.value = false;
  } catch {
    error.value = "No se pudo guardar. Actualiza el diario y revisa los permisos.";
    note.value = "";
    failed.value = true;
  } finally {
    saving.value = false;
  }
}
</script>
