# Diario emocional #28 · Consentimiento y contexto para IA

Este bloque prepara el acceso a fuentes autorizadas en el emulador. En Registro emocional, para una terapia activa seleccionada, el paciente puede autorizar o retirar el uso de contexto con IA. La decisión es independiente del permiso para compartir diario con el psicólogo, de permisos de resumen o chat y de alertas. La vista profesional tiene un campo separado de orientación, con autor verificado en servidor, fecha y versión de la orientación propia. El profesional no recibe el estado del permiso del paciente ni acceso al diario, los resultados de IA o las notas privadas de otros autores por esta vía.

## Contrato de servidor

- `manageAiContextConsent28` admite `status`, `grant` y `revoke`. Se verifica la titularidad, la vigencia de la terapia y la vinculación. Otorgar requiere confirmación explícita y la revisión que mostró el servidor. Las transiciones se registran con actor y hora del servidor en `therapy_ai_context_consents_qa/{therapyId}` y su historial. Cambios de vínculo o de los controles de privacidad #17 invalidan permisos anteriores. El retiro invalida la revisión actual y volver a otorgar crea otra revisión.
- `manageAiOrientation28` admite `status` y `save` al profesional vinculado. Guarda hasta 600 caracteres y rechaza versiones desactualizadas. El valor vacío retira la orientación. La ruta privada `therapy_ai_orientations_qa/{therapyId}/professionals/{therapistId}/authors/{uid}` mantiene separado el texto actual de cada autor. La sustitución del profesional no comparte las orientaciones anteriores. Los clientes no leen ni escriben directamente estas colecciones.
- `prepareAiContext28QA` es interno y devuelve solo un comprobante de titular, terapia, revisión del permiso y versión del vínculo. `readAiContextForUse28QA` revalida ese comprobante, ambas identidades, la vinculación y la decisión de privacidad dentro de la transacción que lee las fuentes actuales. La revocación confirmada impide lecturas posteriores con cualquier comprobante anterior. El contexto se arma en memoria. No hay caché, derivado persistido ni endpoint público que devuelva ese contenido.
- La proyección contiene hasta ocho entradas vigentes, hasta seis pares emoción/intensidad por entrada y hasta 360 caracteres de nota. Excluye archivos, revisiones previas y entradas de otra terapia. Toma solo motivo y temas de la copia de encuesta de la cita inicial vinculada y confirmada. Si falta esa copia, omite la encuesta. Toma títulos y descripciones de hasta tres metas activas y la orientación expresa vigente. No consulta el perfil de encuesta completo, otras citas, notas privadas, conversaciones ni expedientes. Los IDs de las fuentes se usan para comprobar pertenencia y quedan fuera del payload.

## Reproducción

Usa Auth, Firestore y Functions de `demo-lurems-followup` en loopback y datos ficticios. Habilita `ENABLE_PRIVACY_17_QA=true`, su control de runtime, `ENABLE_DIARY_28_QA=true` y `ENABLE_AI_CONTEXT_28_QA=true`. Para la Web App habilita también `VITE_ENABLE_PRIVACY_17_QA=true`, `VITE_ENABLE_DIARY_28_QA=true`, `VITE_ENABLE_AI_CONTEXT_28_QA=true` y el proyecto/cliente emulado, como en la guía de [diario manual](diario-manual-28.md).

En una sesión con los emuladores activos, ejecuta `node --test --test-concurrency=1 tests/ai-context-28.integration.test.mjs tests/diary28.integration.test.mjs tests/privacy17.integration.test.mjs`. Usa Playwright con Vite en `127.0.0.1:5178` para `tests/browser/ai-context-28.spec.mjs`. Repite la prueba sin las dos flags de contexto IA y con las flags del diario aún activas. Comprueba que las pantallas existentes cargan y no invocan las nuevas funciones.

GPT-6.2 Sol sigue siendo la elección para una futura prueba autorizada. Este bloque no conecta un modelo ni implementa chat, alertas, resúmenes persistidos, llamadas externas o consumo Lumis. Hace falta QA alojada aislada antes de incorporar un proveedor real.

## Consumidor ficticio y respuesta diferida

El módulo interno `functions/src/therapy/aiConsumer28.js` requiere además `ENABLE_AI_CONSUMER_28_QA=true`. No añade una ruta, interfaz de conversación, trabajo en segundo plano ni acceso a un proveedor. El adaptador produce una respuesta de texto fijo según si hay contexto autorizado y no realiza I/O. La espera se puede controlar en las pruebas sin recibir contexto ni salida.

1. `prepareAiConsumption28QA` comprueba identidad y autorización, y devuelve un manejador opaco en memoria. El manejador conserva solo el comprobante interno y se consume una vez. Un reintento sobre un trabajo iniciado o descartado exige una nueva solicitud explícita.
2. `consumeAiContext28QA` verifica la cuenta Auth actual y vuelve a comprobar la terapia, el vínculo, la revisión del consentimiento y los controles de privacidad antes de evaluar la simulación. El comprobante incluye la versión de la terapia, del profesional vinculado y los cambios de estado de ambas cuentas, para detectar transiciones que luego se reviertan. La evaluación ficticia es pura y se ejecuta dentro de la transacción de lectura, que puede reintentarse.
3. Antes de aceptar la respuesta, se vuelven a verificar la cuenta Auth, las flags, el permiso y las fuentes. Se compara una huella temporal del contenido mínimo y de las versiones leídas. Si hubo revocación, cambio de vínculo, estado, permiso o fuentes durante la espera, el resultado es únicamente `{status: "discarded"}`. Un fallo de la espera o de la comprobación también descarta. El proceso no registra ni persiste contexto, huellas o resultados, y no conserva el contexto entre ambos pasos.

Con las variables de emulador indicadas arriba, ejecuta:

```sh
ENABLE_AI_CONSUMER_28_QA=true node --test tests/ai-consumer-28.integration.test.mjs
node --test --test-concurrency=1 tests/ai-consumer-28.integration.test.mjs tests/ai-context-28.integration.test.mjs tests/diary28.integration.test.mjs tests/privacy17.integration.test.mjs
```

La primera ejecución usa identidades verificadas en Auth emulado, concede y revoca el permiso mediante Functions HTTP y prueba el trabajo interno entre transiciones reales de Firestore. La segunda comprueba que el consumidor queda cerrado con su flag apagada y que el consentimiento, el diario y #17 siguen operando. Este bloque no incorpora borradores privados ni resultados persistidos. Queda pendiente definir y probar su retención y revocación antes de incorporarlos.

## Borrador personal en QA

`manageAiDraft28` requiere `ENABLE_AI_DRAFT_28_QA=true`, además de las flags de consumidor y contexto. Solo funciona en Auth, Firestore y Functions de `demo-lurems-followup` en loopback. El paciente autenticado debe ser titular de una terapia activa y conservar el consentimiento, la cuenta y el vínculo válidos. El callable no permite especificar destinatario, pedir un borrador ajeno, suplantar roles ni guardar una respuesta del cliente. Firestore deniega el acceso directo a la colección.

| Acción | Entrada además de `therapyId` y `action` | Resultado |
| --- | --- | --- |
| `resume` | Ninguna | Estado activo con turnos, ID, generación, versión y fecha límite, o estado vacío con generación y revisión del permiso. |
| `create` | `generation`, `consentRevision` y `operationId` | Crea un borrador vacío o repite la apertura del mismo borrador vivo. Parte del estado vacío observado por el paciente. |
| `append` | `draftId`, `version`, `operationId` y `text` | Recibo `saved` con ID y versión. Una respuesta diferida invalidada devuelve `discarded` sin contenido y sin guardar el turno. |
| `discard` | `draftId` y `version` | Quita los turnos y devuelve un estado vacío. Repetir el descarte sobre ese mismo borrador es idempotente. |

Se admite un borrador por terapia, hasta doce turnos y 1200 caracteres por mensaje del paciente. Las versiones comienzan en cero y avanzan con cada turno confirmado. Repetir un turno con el mismo identificador, versión original y texto devuelve su recibo. La comparación de versión impide que dos escrituras distintas ocupen el mismo turno. La simulación es pura y sin coste, por lo que una carrera puede evaluarla dos veces. La transacción de aceptación confirma como máximo una escritura por turno.

La respuesta ficticia distingue una pregunta del resto del texto sin repetir lo que escribió el paciente ni devolver el contexto. El contexto de diario, encuesta, meta y orientación no se copia al borrador. La aceptación vuelve a validar la revisión del consentimiento, el vínculo, la versión del borrador y las fuentes. La persistencia se efectúa en esa misma transacción de Firestore. El callable de escritura devuelve solo un recibo. El contenido se obtiene mediante una lectura autorizada posterior.

La fecha límite es fija a las 24 horas desde la creación. Al vencer deja de poder recuperarse o ampliarse. Una lectura autorizada lo archiva y limpia; el mantenimiento interno `expireAiDrafts28QA` también limpia vencidos en páginas de hasta 25. Retirar el consentimiento limpia el borrador en la transacción del retiro. Cambiar de vínculo o de revisión vigente impide retomar el borrador anterior, incluso al reautorizar. Las transiciones conservan solo un registro archivado por terapia con ID, propietario, versión, fechas y motivo. El texto, las respuestas y los IDs de operación se retiran del documento al archivarlo. El siguiente borrador reemplaza esa metadata. El QA local no instala TTL, cron ni borrado de cuentas. La limpieza por vencimiento de borradores abandonados requiere ejecutar el mantenimiento local; la política de retención de un futuro entorno alojado queda pendiente.

En el mismo entorno sintético de los apartados anteriores, ejecuta `ENABLE_AI_DRAFT_28_QA=true node --test --test-concurrency=1 tests/ai-draft-28.integration.test.mjs tests/ai-consumer-28.integration.test.mjs` con las flags de contexto y consumidor activas. Repite `tests/ai-draft-28.integration.test.mjs` con la del borrador apagada. Las pruebas usan el callable HTTP de Firebase. Para controlar la espera de la respuesta ficticia, también usan el mismo manejador de servidor con una barrera interna y revocan el permiso por el callable real. No hay UI de conversación, guardado final ni permisos para compartir.

### Registro emocional en QA

En el cliente, añade `VITE_ENABLE_AI_DRAFT_28_QA=true` a las flags de contexto y diario. El paciente ve el borrador solo al seleccionar una terapia activa y autorizar su contexto. «Crear borrador» inicia una conversación simulada y «Retomar borrador» carga del servidor el texto vigente. «Enviar y guardar en borrador» guarda cada turno confirmado. La vista muestra la fecha límite en hora de Lima. «Descartar borrador» solicita confirmación antes de retirar el texto.

La interfaz borra el texto de la vista durante una mutación, al cambiar terapia, ocultar la pestaña o perder permiso. Revalida con el servidor antes de mostrar el resultado y periódicamente mientras el borrador está abierto. Al detectar una versión distinta, pide abrirlo de nuevo. La caducidad, los límites y la autorización siguen decidiéndose en el servidor. El cliente no usa almacenamiento local para mensajes ni respuestas. Una revisión originada en otra sesión se detecta en la siguiente comprobación autorizada.

Con el cliente Vite y los tres emuladores locales activos, ejecuta `tests/browser/ai-draft-28.spec.mjs` en escritorio y móvil con la flag de borrador activa y apagada. El caso usa la entrada real de Registro emocional, comprueba retomar, conflictos de versión, duplicados, cancelación y confirmación de descarte y retiro de consentimiento ante una respuesta de red retrasada. El diario manual conserva su punto de entrada.

## Ficha emocional y confirmación final en QA

`manageAiSummary28` opera únicamente en el entorno emulado de las secciones anteriores y requiere también `ENABLE_AI_SUMMARY_28_QA=true`. El paciente titular puede preparar una ficha cuando quiera, incluso antes de escribir un turno. Solo se propone la primera emoción vigente disponible del contexto autorizado, con su intensidad, y las notas empiezan vacías. La persona puede corregir emoción, intensidad de 1 a 10 y notas de hasta 1200 caracteres. Esta operación es determinista y no usa un modelo.

| Acción | Datos además de `therapyId` y `action` | Resultado |
| --- | --- | --- |
| `prepare` | `draftId`, `draftVersion` | Vista previa privada con `previewId`, `revision` y los tres campos editables. Repetir devuelve la vista vigente para esa versión del borrador y de las fuentes. |
| `edit` | `draftId`, `draftVersion`, `previewId`, `revision`, `operationId`, `emotion`, `intensity`, `notes` | Vista previa corregida. Cada corrección incrementa la revisión y conserva internamente la anterior. |
| `confirm` | Identificadores y versiones de la vista previa, `operationId` y `confirm: true` | Recibo `saved` con `summaryId`, revisión y fecha. Solo un reintento idéntico devuelve el mismo recibo. |
| `discard` | Identificadores y versiones de la vista previa | Retira la ficha provisional y su historial de correcciones. El borrador de conversación sigue disponible mientras conserve su autorización. |
| `read` | `summaryId` | Recibo y campos de la ficha confirmada del titular. No incluye la conversación ni las correcciones archivadas. |

La ficha provisional vive dentro del borrador privado. Si el borrador vence, se descarta o se le retira el consentimiento, no se puede confirmar ni recuperar la ficha. Cambiar la conversación o las fuentes obliga a preparar una vista nueva. Una confirmación comprueba otra vez la cuenta Auth, la terapia activa, el vínculo, el permiso, el origen de contexto y las versiones de borrador y vista previa. En una transacción escribe la ficha en `therapy_ai_summaries_qa` con sus correcciones, guarda los turnos completos en el almacén separado `therapy_ai_conversations_qa` y archiva el borrador sin texto. Ambos almacenes quedan privados por defecto. Este bloque expone solo la lectura de ficha al titular y no concede acceso a la conversación final ni a un profesional. Mientras no se confirme, no existe registro final. Los permisos de diario, resumen y conversación siguen separados.

En QA, la lectura posterior de una ficha también exige la misma autorización, vínculo y versiones de fuentes. Revocar e incluso reautorizar no reactiva el acceso al contenido anterior. Las colecciones confirmadas se conservan como registros privados de prueba. El diseño de retención de registros finales para un futuro entorno alojado y la limpieza programada quedan pendientes. El diario manual no recibe copias de las fichas.

Ejecuta `tests/ai-summary-28.integration.test.mjs` con Auth, Firestore y Functions de `demo-lurems-followup`, primero con la flag activa y luego apagada, manteniendo activas las flags del borrador y contexto. Los casos usan el callable HTTP, prueban edición y confirmación concurrentes, reintentos, caducidad, revocación, cambios de fuentes y acceso directo denegado incluso para Admin. Los permisos para compartir son un bloque posterior.

### Ficha en Registro emocional

Activa `VITE_ENABLE_AI_SUMMARY_28_QA=true` junto con las flags de cliente de diario, contexto y borrador. Con la autorización del paciente vigente y el borrador abierto, «Terminar y preparar ficha» permite revisar la emoción, intensidad y notas. «Revisar y guardar ficha» muestra los datos que se confirmarán. «Descartar ficha» quita la vista provisional tras una confirmación y devuelve a la conversación. La ficha y la conversación completa conservan su carácter privado.

La pantalla vuelve a consultar la ficha mientras está abierta. Un conflicto deja visible la versión vigente tras revalidar el borrador. Si hay cambios locales del paciente, puede recuperarlos de forma explícita en esa misma ficha. Si se pierde el recibo de una operación, el reintento conserva sus identificadores. El cambio de terapia, la caducidad y el retiro de consentimiento cierran la vista. Los cambios del formulario se mantienen solo en la pestaña y no se recuperan tras perder esa autorización.

Ejecuta `tests/browser/ai-summary-28.spec.mjs` en Chromium de escritorio y móvil con Vite y Auth, Firestore y Functions emulados. Prueba con la flag de ficha activa, con solo esa flag apagada y con la de contexto apagada. El caso confirma que sigue disponible el diario manual, comprueba conflicto entre sesiones, recuperación de cambios, doble clic, pérdida de recibo, descarte y revocación frente a una respuesta retrasada. Los permisos de compartir y el mantenimiento periódico quedan fuera de esta fase.

### Permisos independientes de ficha y conversación

`manageAiShare28` requiere `ENABLE_AI_SHARE_28_QA=true` y las flags previas, exclusivamente en los emuladores locales de `demo-lurems-followup`. Recibe `therapyId`, `recordId` (el ID del registro confirmado) y `action`.

- `status` es del paciente titular y devuelve `summary`, `conversation`, `eligible`, `revision` y `authorityVersion`. Guardar una ficha deja ambos permisos apagados.
- `set` recibe los dos booleanos explícitos, `revision` y `authorityVersion` de la consulta, `operationId` y `confirm: true`. Un reintento idéntico devuelve el estado vigente sin reactivar accesos. El historial guarda únicamente actor, terapia, vínculo, revisión, permisos y fecha, sin texto clínico.
- `read` recibe `resource: "summary"` o `resource: "conversation"`. Solo el psicólogo actualmente vinculado puede leer el recurso autorizado. Se excluye el rol Admin. El lector entrega la ficha sin correcciones históricas o los turnos sin ficha. Las colecciones siguen privadas para clientes Firestore.

El permiso del diario es una condición adicional, independiente del consentimiento para contexto IA. Su retiro invalida también los accesos históricos a ficha y chat. Volver a compartir el diario exige una nueva autorización por registro. Se verifica vigencia de las fuentes mediante sus versiones sin leer su texto para esta comprobación. Cambiar el vínculo no transfiere registros ni permisos. Este bloque añade endpoints de QA; queda pendiente su interfaz. Para reproducir, ejecuta `tests/ai-share-28.integration.test.mjs` con la flag nueva activa y apagada.
