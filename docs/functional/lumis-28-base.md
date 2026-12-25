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

## Enlace con las sesiones QA de #23

Los puntos de entrada existentes conservan los controles de #23. Una reserva nueva cubierta con saldo demo solo genera Lumis al confirmar el débito del monedero. Si hay una diferencia, `manageRescheduleQA` obtiene el resultado sintético en servidor y la liquidación de la reserva valida importe, titular y recibo antes de acreditar. La conciliación automática se integra solo si la política, la operación y el recibo corresponden a pruebas y coinciden cita, pago y participantes. Las notificaciones del cliente y los estados pendientes no generan saldo.

La confirmación y la actualización de Lumis se escriben en la misma transacción. Firestore serializa el orden en el documento de saldo de la terapia. La cancelación autorizada de la cita por Web App y la devolución verificada del pago QA asociado ponen a cero su saldo activo. Una revisión de devolución solo lo anula cuando el flujo vigente cancela efectivamente la cita. Una reprogramación, un cambio de asistencia, un cierre de terapia y el reintento de un recibo no recargan el saldo.

Activa `ENABLE_LUMIS_28_QA=true` junto con `ENABLE_RESCHEDULE_PENALTY_PREVIEW=true` y `ENABLE_RESCHEDULE_CREDIT_DEMO=true` para el recorrido de monedero en los emuladores. Con las políticas sintéticas de `tests/helpers/pilot-policy.mjs`, ejecuta `FUNCTIONS_EMULATOR=true node --test tests/lumis-session-events.integration.test.mjs` dentro de `firebase emulators:exec`. La prueba usa las funciones de reserva, confirmación demo, reprogramación y cancelación que llama la Web App.

Esta integración cubre las transacciones de Web App y conciliación automática sintética. La conciliación manual y las cancelaciones de LuremsAdmin requieren su propio contrato si se incorporan más adelante. No hay migración retroactiva ni ruta de lectura de saldo para el cliente. La siguiente pieza de Web App es mostrar el saldo autorizado al paciente por terapia.

## Saldo visible en el diario

En `/registro-emocional`, el paciente selecciona su terapia activa para consultar el indicador de Lumis. Un saldo revocado o agotado muestra 0. Una terapia sin recarga muestra «Sin recarga todavía». El indicador permite volver a consultar y se actualiza al regresar a la pestaña. El diario manual funciona también durante la carga, con saldo cero o si la consulta falla.

Habilita `VITE_ENABLE_LUMIS_28_QA=true` junto con las flags del diario manual para el cliente demo. La callable `getPatientLumisBalance` usa `ENABLE_LUMIS_28_QA=true` y el aislamiento de servidor ya descrito. Comprueba acceso de paciente, titularidad, terapia activa y vigencia del perfil. La respuesta v1 devuelve solo estado y, si hay saldo válido, Lumis enteros y porcentaje redondeados hacia abajo. La colección de saldos conserva las reglas de acceso existentes.

El caso de API está en `tests/lumis-session-events.integration.test.mjs`. El caso de Chromium móvil y escritorio está en `tests/browser/lumis-balance.spec.mjs` y cubre la selección entre tres terapias, un registro manual sin recarga, una reserva demo, su cancelación y la revocación del acceso al cerrar la terapia.
