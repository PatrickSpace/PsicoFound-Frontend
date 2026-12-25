# #30 · Bandeja sintética de notificaciones

Primer bloque de servidor. `ENABLE_NOTIFICATION_CENTER_30_QA=true` tiene efecto únicamente en `demo-lurems-followup`, con Functions, Auth y Firestore emulados en loopback. La colección `notification_center_qa` queda protegida por la denegación por defecto de Firestore. El feed actual de la campana y sus correos transaccionales conservan su flujo.

El generador interno `enqueueNotification30QA` usa plantillas fijas de prioridad y destino. El evento es un identificador opaco sintético. Cada combinación de evento y destinatario por perfil se crea una sola vez en una transacción. Los reintentos mantienen fecha y contenido. Un reintento con prioridad contradictoria falla. La ruta se decide en el servidor a partir de la plantilla y del perfil; la pantalla de destino conserva sus controles habituales.

- `listNotificationCenter30` recibe `{mode, cursor?, priority?}`. El perfil debe pertenecer a la cuenta autenticada. Devuelve páginas de hasta 25 avisos, con urgentes antes que importantes y generales. Dentro de cada prioridad, los más recientes van primero. El contador de no leídos cubre todas las páginas del perfil aunque se filtre por prioridad.
- `markNotificationCenter30Read` recibe `{mode, id}`. Solo establece la primera fecha de lectura de un aviso del propio perfil. Los urgentes pueden requerir revisión. Esta acción no altera la revisión.

- `confirmNotificationCenter30Review` recibe `{mode:"psychologist", id}`. El aviso debe ser urgente y pertenecer al psicólogo autenticado y al vínculo activo de terapia que fijó el generador QA. El servidor verifica de nuevo el perfil profesional y la asignación dentro de la transacción. Guarda el primer sello de revisión y el actor en el aviso privado. Los reintentos devuelven el mismo sello. No cambia la lectura ni el estado de entrega.

No hay callable para crear avisos. Los urgentes existentes sin terapia vinculada conservan el estado pendiente y no ofrecen confirmación. La proyección de bandeja comunica solo el estado de revisión. No devuelve la terapia, el identificador del profesional ni el actor. Seguimiento y cierre requieren transiciones clínicas explícitas en un bloque futuro. Las alertas clínicas y los envíos quedan pendientes.

El caso `tests/notification-center-30.integration.test.mjs` usa Auth, Firestore y Functions locales. Inicia sesiones sintéticas de paciente y psicólogo y llama a las dos funciones mediante su protocolo HTTP real. Con el proyecto demo, las políticas QA de Web App y la flag activa, ejecutar `node --test tests/notification-center-30.integration.test.mjs` dentro de `firebase emulators:exec --config firebase.followup-test.json --project demo-lurems-followup --only auth,firestore,functions`.

## Campana QA y pruebas locales

Con `VITE_ENABLE_NOTIFICATION_CENTER_30_QA=true`, `VITE_USE_FIREBASE_EMULATORS=true` y proyecto cliente `demo-lurems-followup`, la campana usa la bandeja del perfil activo. El contador se consulta al montar la campana y al abrirla. El diálogo tiene filtros, paginación y control explícito de lectura. Abrir un enlace interno válido registra lectura y conserva la revisión urgente pendiente. En el perfil del psicólogo, los urgentes vinculados a una terapia ofrecen el botón «Confirmar revisión». Un cambio de asignación o la baja profesional bloquean la escritura aunque el botón siga visible hasta recargar la bandeja. Una solicitud fallida muestra un error y permite reintentar. Con la flag cliente apagada se usa el feed anterior.

Usar un entorno aislado, emuladores y cuentas sintéticas. En la raíz de Web App, con Firebase CLI, el JAR y Chromium preparados:

```bash
export GCLOUD_PROJECT=demo-lurems-followup
export ENABLE_NOTIFICATION_CENTER_30_QA=true PATIENT_VALIDATION=true
export VITE_USE_FIREBASE_EMULATORS=true VITE_FIREBASE_PROJECT_ID=demo-lurems-followup
export VITE_FIREBASE_API_KEY=synthetic-only VITE_FIREBASE_APP_ID=synthetic-only
export VITE_FIREBASE_AUTH_DOMAIN=demo-lurems-followup.firebaseapp.com
export LEGAL_DOCUMENT_VERSION=review-2026-10-06
export LEGAL_TERMS_URL=https://example.test/terms
export LEGAL_PRIVACY_URL=https://example.test/privacy
export VITE_LEGAL_DOCUMENT_VERSION="$LEGAL_DOCUMENT_VERSION"
export VITE_TERMS_URL="$LEGAL_TERMS_URL" VITE_PRIVACY_URL="$LEGAL_PRIVACY_URL"
export ELIGIBILITY_POLICY_JSON="$(node --input-type=module -e 'import {syntheticEligibility} from "./tests/helpers/pilot-policy.mjs"; console.log(JSON.stringify(syntheticEligibility))')"
export COMMERCIAL_POLICY_JSON="$(node --input-type=module -e 'import {syntheticCommercial} from "./tests/helpers/pilot-policy.mjs"; console.log(JSON.stringify(syntheticCommercial))')"
export PRIVACY_POLICY_JSON="$(node --input-type=module -e 'import {syntheticPrivacy} from "./tests/helpers/pilot-policy.mjs"; console.log(JSON.stringify(syntheticPrivacy))')"
firebase emulators:exec --config firebase.followup-test.json --project "$GCLOUD_PROJECT" \
  --only auth,firestore,functions 'bash -e -c "
    node --test tests/notification-center-30.integration.test.mjs
    for flag in true false; do
      export VITE_ENABLE_NOTIFICATION_CENTER_30_QA=\$flag
      node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5178 --strictPort &
      vite_pid=\$!
      trap \"kill \$vite_pid 2>/dev/null || true\" EXIT
      curl --retry 20 --retry-delay 1 --retry-connrefused -fsS http://127.0.0.1:5178/login >/dev/null
      node node_modules/@playwright/test/cli.js test tests/browser/notification-center-30.spec.mjs
      kill \$vite_pid
      wait \$vite_pid || true
      trap - EXIT
    done
  "'
```


El recorrido `assigned psychologist explicitly confirms review` comprueba en escritorio y móvil que abrir la sesión no revisa el urgente, que un fallo permite reintentar y que la revisión persiste al recargar. El caso HTTP verifica concurrencia, recibo idempotente, destinatarios y perfiles ajenos, cambios en la asignación y altas de avisos compatibles con datos anteriores. Para comprobar las tres callables con flag de servidor apagada, ejecutar el mismo caso HTTP en emuladores nuevos sin `ENABLE_NOTIFICATION_CENTER_30_QA`.
