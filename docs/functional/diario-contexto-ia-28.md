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
