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

## Consumo interno y contrato para #31

El diario manual y la Web App no llaman al núcleo de consumo. Las funciones internas `reserveLumisUsage(app, scope, estimate)` y `settleLumisUsage(app, scope, result)` exigen el mismo aislamiento de proyecto demo que el saldo. El servidor construye `scope = { uid, therapyId, sessionId, operationId }` y reserva antes de ejecutar. La reserva liga el identificador de operación a la sesión y al orden de la recarga vigentes, comprueba titularidad, cita confirmada y acceso, y retiene presupuesto en una transacción. Solo `created: true` identifica la primera reserva. Un reintento consulta el mismo registro. Un resultado prematuro devuelve `not_reserved` y puede reenviarse luego de comprobar la reserva.

Los contadores `input` y `output` son totales inclusivos. `cachedInput` es una parte de `input` y `reasoning` una parte de `output`. Una futura integración debe normalizar el reporte del proveedor a este contrato antes de conciliar. Los cuatro tramos se valoran con enteros nano-PEN por token. Se acumula con `BigInt` y se redondea hacia arriba una sola vez a micro-PEN por operación. La tarifa v1 de QA usa únicamente valores sintéticos. No representa un precio de modelo.

El saldo visible descuenta lo retenido. Una conciliación válida carga como máximo lo reservado, libera el excedente de la retención y conserva el total medido y cualquier diferencia en la bitácora privada. Una respuesta tardía de una recarga sustituida o revocada conserva el resultado en auditoría y carga cero. Cancelar la sesión pone su saldo y sus retenciones a cero en el mismo commit. Antes de cobrar se revalidan la cita, el titular y la revisión de privacidad. Los cambios de privacidad cierran el consumo pendiente sin deuda, incluso si el perfil se reactiva antes de que llegue la respuesta. `failed` significa que el servidor verificó que no hubo consumo facturado. Un estado desconocido debe esperar evidencia para conciliar.

Para #31, publica versiones inmutables para nuevas recargas y para tarifas futuras. Cada recarga conserva su configuración de presupuesto, y cada operación guarda la versión de presupuesto y la tarifa completa aplicada al reservar. Las versiones posteriores requieren soporte explícito del servidor y de la proyección de saldo antes de poder usarse. Conserva la configuración aplicada a operaciones previas. Las reglas existentes deniegan acceso directo a `lumis_usage_qa`; el cliente recibe solo la proyección autorizada del saldo. La reserva de crisis queda para su propia pieza.

### Inicio, vencimiento y evidencia

El núcleo permanece interno y usa `ENABLE_LUMIS_28_QA`, Auth y Firestore emulados en loopback y proyecto demo. El flujo de prueba es reservar, reclamar una sola vez y conciliar. La reserva guarda un plazo de inicio de dos minutos. `claimLumisUsage` revisa otra vez la sesión y el acceso, calcula el costo máximo con las tarifas más altas de cada tramo inclusive y exige que quepa en la retención. Solo acepta el adaptador contractual `fixture-v1`. Ninguna llamada externa está instalada. Solo el resultado `claimed: true` habilita al ejecutor ficticio. El mismo identificador no se despacha de nuevo después de una reclamación, incluso si el trabajador se detiene antes de recibir respuesta.

`recoverDueLumisUsage` recorre hasta 25 plazos vencidos reproducibles desde Firestore y procesa cada operación en su transacción. También se puede ejecutar `recoverLumisUsage` por identificador. Las reservas con plazo que nunca se reclamaron vencen y liberan la retención de su recarga. Cinco minutos después de reclamar, una operación pendiente pasa a `billing_unknown` y conserva la retención. Un registro antiguo sin plazo se trata por identificador como ambiguo. La revisión de `billing_unknown` se hace sobre ese estado durable. Un timeout o una consulta vacía no prueban costo cero. La conciliación de una operación iniciada o ambigua exige evidencia final del adaptador de prueba, asociada al identificador de operación y con recibo estable. Una repetición usa la misma evidencia. Si la recarga se sustituyó o revocó, la auditoría conserva el resultado observado y la recarga nueva queda intacta.

Antes de conectar un proveedor real, su adaptador deberá demostrar que puede imponer el límite antes de enviar cada operación. Debe medir o acotar la entrada completa, exigir un tope de salida que incluya razonamiento facturable, impedir costos extra fuera de la reserva y usar una clave de idempotencia reconocida por el proveedor. La evidencia debe venir de una fuente verificable del proveedor y distinguir un resultado facturado de una confirmación definitiva de costo cero. El núcleo registra una desviación del límite y cobra como máximo la retención. La contabilización de una desviación sirve para auditoría. No sustituye el límite en el proveedor. La invocación periódica del recuperador y la consulta externa de evidencia quedan pendientes de una futura integración autorizada.

## Lectura de la política #31 en Web App

`ENABLE_LUMIS_31_WEB_QA=true` activa el lector exclusivamente en el proyecto común `demo-lurems-31`, junto con `ENABLE_LUMIS_28_QA=true` y los emuladores locales ya exigidos. Con el lector apagado, las recargas nuevas conservan el presupuesto QA v1 de 200 céntimos.

Al crear una recarga, Web App lee `lumis_31_demo/current.version` y `lumis_31_demo/current/versions/{version}` dentro de la transacción de confirmación. Valida que la versión coincida, PEN, 100 Lumis, 50 de reserva de crisis y un importe entero positivo convertible a micro-PEN sin pérdida. Una política inválida o ausente impide confirmar la recarga y revierte la transacción QA. En la recarga y su registro por sesión se guarda solo la fuente, versión, moneda, Lumis y presupuesto convertido. La cifra de crisis se valida para comprobar el contrato y queda fuera del cálculo. Las recargas ya registradas, su lectura y su consumo mantienen su instantánea aunque el puntero cambie o desaparezca.

El caso `tests/lumis31-web.integration.test.mjs` usa los emuladores de Web App con documentos sintéticos que representan el contrato publicado por Admin. Cubre las versiones 1 y 2, reintentos, rechazo sin efectos, acceso directo denegado y separación de terapias. La publicación de políticas desde LuremsAdmin y su consumo por Web App en el mismo emulador quedan pendientes de una prueba conjunta. [Contrato Admin en el commit 4cbc3e0](https://github.com/PatrickSpace/LuremsAdmin/blob/4cbc3e077fc15c534d1ff0a4ad0cd574dc6ff127/docs/functional/lumis-31.md)
