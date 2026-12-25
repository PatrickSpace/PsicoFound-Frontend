# Lumis por terapia · núcleo QA de #28

La configuración v1 fija 100 Lumis con presupuesto de S/2 (2 000 000 millonésimas de PEN). Cada recarga guarda una copia de esa versión. El presupuesto se representa en enteros y es independiente de precios, créditos y devoluciones de #23.

El módulo interno registra confirmaciones sintéticas en una transacción por terapia. Cada sesión conserva su identidad aunque cambie de fecha. Una confirmación nueva sustituye el saldo anterior, repetirla es idempotente y reprogramar no escribe. Cancelar o reembolsar deja a cero el saldo asociado si sigue vigente, sin deuda ni restauración de un saldo anterior. Se conserva la marca de revocación cuando llega primero para que una confirmación retrasada tampoco cargue saldo. El orden de confirmación es por terapia y debe proceder de una fuente de servidor estable, no de la fecha de la cita.

El módulo exige `ENABLE_LUMIS_28_QA=true`, `FUNCTIONS_EMULATOR=true`, un proyecto demo y emuladores Auth/Firestore en loopback. El proyecto configurado en Admin SDK debe coincidir. Las reglas existentes deniegan acceso directo del cliente al saldo y al registro de sesiones. La prueba llama al módulo interno con datos sintéticos. En esta entrega la reserva y el cobro existentes siguen siendo el único recorrido de usuario y sirven para comprobar regresión. Aún falta enlazar los eventos autorizados de #23 y validar el saldo desde la Web App.

## Prueba aislada

En un contenedor sin red externa, con dependencias, JAR y Firebase CLI preparados, ejecutar desde la raíz:

```bash
export GCLOUD_PROJECT=demo-lurems-followup
ENABLE_LUMIS_28_QA=true firebase emulators:exec \
  --project "$GCLOUD_PROJECT" --config firebase.followup-test.json \
  --only auth,firestore,functions \
  'FUNCTIONS_EMULATOR=true node --test functions/src/lumis/sessionBudget.test.js'
```

Para la regresión de #23, usa las políticas sintéticas de `tests/helpers/pilot-policy.mjs` y los comandos del runner `tests/run-patient-isolated.mjs`. El recorrido del paciente está en `tests/browser/payment-deadline.spec.mjs`.

La siguiente pieza es conectar una fuente sintética de confirmación/cancelación que verifique vínculo, procedencia y orden en servidor. El consumo por tarifas ponderadas, la reserva gratuita de crisis, la UI, la IA y el enlace a pagos reales quedan pendientes.
