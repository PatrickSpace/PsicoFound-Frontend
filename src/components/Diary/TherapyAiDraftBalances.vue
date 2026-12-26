<template>
  <section class="draft-balances mb-4" aria-label="Lumis de esta conversación">
    <dl v-if="balances" class="draft-balances__items">
      <div>
        <dt class="text-body-2 font-weight-medium">Saldo ordinario de la terapia</dt>
        <dd class="text-body-2" aria-live="polite">
          <template v-if="balances.regular.status === 'available'">
            {{ balances.regular.lumis }} Lumis · {{ balances.regular.percent }}%
          </template>
          <template v-else-if="balances.regular.status === 'no_grant'">Sin recarga todavía</template>
          <template v-else>Saldo no disponible</template>
        </dd>
      </div>
      <div v-if="balances.crisis">
        <dt class="text-body-2 font-weight-medium">Reserva gratuita de crisis</dt>
        <dd class="text-body-2" aria-live="polite">
          <template v-if="balances.crisis.status === 'available'">
            {{ balances.crisis.lumis }} de {{ balances.crisis.maxLumis }} Lumis disponibles
          </template>
          <template v-else-if="balances.crisis.status === 'no_grant'">
            Hasta {{ balances.crisis.maxLumis }} Lumis por conversación cuando se activa la asistencia
          </template>
          <template v-else>Reserva no disponible</template>
        </dd>
        <dd class="text-caption">Sin deuda ni descuentos al saldo ordinario.</dd>
      </div>
    </dl>
    <details v-if="supportMessage" class="mt-3 text-body-2">
      <summary>Opciones de ayuda humana sin saldo</summary>
      <p class="mt-2 mb-0">{{ supportMessage }}</p>
    </details>
  </section>
</template>

<script setup>
defineProps({
  balances: { type: Object, default: null },
  supportMessage: { type: String, default: "" },
});
</script>

<style scoped>
.draft-balances {
  border: 1px solid rgb(var(--v-theme-secondary) / .2);
  border-radius: 8px;
  padding: .75rem;
}
.draft-balances__items {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
  gap: .75rem 1rem;
}
.draft-balances__items dd {
  margin: 0;
}
.draft-balances summary { cursor: pointer; }
</style>
