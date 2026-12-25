# #30 · Bandeja sintética de notificaciones

Primer bloque de servidor. `ENABLE_NOTIFICATION_CENTER_30_QA=true` tiene efecto únicamente en `demo-lurems-followup`, con Functions, Auth y Firestore emulados en loopback. La colección `notification_center_qa` queda protegida por la denegación por defecto de Firestore. El feed actual de la campana y sus correos transaccionales conservan su flujo.

El generador interno `enqueueNotification30QA` usa plantillas fijas de prioridad y destino. El evento es un identificador opaco sintético. Cada combinación de evento y destinatario por perfil se crea una sola vez en una transacción. Los reintentos mantienen fecha y contenido. Un reintento con prioridad contradictoria falla. La ruta se decide en el servidor a partir de la plantilla y del perfil; la pantalla de destino conserva sus controles habituales.

- `listNotificationCenter30` recibe `{mode, cursor?}`. El perfil debe pertenecer a la cuenta autenticada. Devuelve páginas de hasta 25 avisos, con urgentes antes que importantes y generales. Dentro de cada prioridad, los más recientes van primero. El contador de no leídos cubre todas las páginas del perfil.
- `markNotificationCenter30Read` recibe `{mode, id}`. Solo establece la primera fecha de lectura de un aviso del propio perfil. Los urgentes pueden requerir revisión, cuyo estado permanece independiente.

No hay callable para crear avisos. La campana y el filtro visual para esta nueva bandeja, la confirmación de revisión, las alertas clínicas y el envío simulado quedan para bloques posteriores.

El caso `tests/notification-center-30.integration.test.mjs` usa Auth, Firestore y Functions locales. Inicia sesiones sintéticas de paciente y psicólogo y llama a las dos funciones mediante su protocolo HTTP real. Con el proyecto demo, las políticas QA de Web App y la flag activa, ejecutar `node --test tests/notification-center-30.integration.test.mjs` dentro de `firebase emulators:exec --config firebase.followup-test.json --project demo-lurems-followup --only auth,firestore,functions`.
