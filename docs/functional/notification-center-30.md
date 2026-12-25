# #30 · Bandeja sintética de notificaciones

Primer bloque de servidor. `ENABLE_NOTIFICATION_CENTER_30_QA=true` tiene efecto únicamente en `demo-lurems-followup`, con Functions, Auth y Firestore emulados en loopback. La colección `notification_center_qa` queda protegida por la denegación por defecto de Firestore. El feed actual de la campana y sus correos transaccionales conservan su flujo.

El generador interno `enqueueNotification30QA` usa plantillas fijas de prioridad y destino. El evento es un identificador opaco sintético. Cada combinación de evento y destinatario por perfil se crea una sola vez en una transacción. Los reintentos mantienen fecha y contenido. Un reintento con prioridad contradictoria falla. La ruta se decide en el servidor a partir de la plantilla y del perfil; la pantalla de destino conserva sus controles habituales.

- `listNotificationCenter30` recibe `{mode, cursor?, priority?}`. El perfil debe pertenecer a la cuenta autenticada. Devuelve páginas de hasta 25 avisos, con urgentes antes que importantes y generales. Dentro de cada prioridad, los más recientes van primero. El contador de no leídos cubre todas las páginas del perfil aunque se filtre por prioridad.
- `markNotificationCenter30Read` recibe `{mode, id}`. Solo establece la primera fecha de lectura de un aviso del propio perfil. Los urgentes pueden requerir revisión. Esta acción no altera la revisión.

- `confirmNotificationCenter30Review` recibe `{mode:"psychologist", id}`. El aviso debe ser urgente y pertenecer al psicólogo autenticado y al vínculo activo de terapia que fijó el generador QA. El servidor verifica de nuevo el perfil profesional y la asignación dentro de la transacción. Guarda el primer sello de revisión y el actor en el aviso privado. Los reintentos devuelven el mismo sello. No cambia la lectura ni el estado de entrega.

No hay callable para crear avisos. Los urgentes existentes sin terapia vinculada conservan el estado pendiente y no ofrecen confirmación. La proyección de bandeja comunica solo el estado de revisión. No devuelve la terapia, el identificador del profesional ni el actor. Seguimiento y cierre requieren transiciones clínicas explícitas en un bloque futuro. Las alertas clínicas y los envíos reales quedan pendientes.

El caso `tests/notification-center-30.integration.test.mjs` usa Auth, Firestore y Functions locales. Inicia sesiones sintéticas de paciente y psicólogo y llama a las funciones públicas mediante su protocolo HTTP real. Con el proyecto demo, las políticas QA de Web App y la flag activa, ejecutar `node --test tests/notification-center-30.integration.test.mjs` dentro de `firebase emulators:exec --config firebase.followup-test.json --project demo-lurems-followup --only auth,firestore,functions`.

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
    export FUNCTIONS_EMULATOR=true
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

## Correo urgente simulado

`ENABLE_NOTIFICATION_CENTER_30_URGENT_EMAIL_QA=true` agrega la cola de correo al modo QA de la bandeja. Ambas flags deben estar activas y la ejecución debe usar el proyecto demo y sus emuladores locales. Cada aviso urgente nuevo con `therapyId` y un destinatario autorizado crea su trabajo de correo en la misma transacción que el aviso. Los avisos importantes, generales, los urgentes sin vínculo y los avisos anteriores siguen disponibles únicamente en la bandeja. Repetir un evento conserva su aviso y su trabajo originales.

`captureUrgentEmail30QA` es una función interna invocada por los casos de prueba. No hay callable, temporizador ni proveedor de correo. Consulta el aviso, la asignación exacta de terapia, ambos perfiles y el bloqueo #17 en la transacción de entrega. Si alguien ya confirmó la revisión del aviso, el vínculo cambió o dejó de estar autorizado, registra `suppressed`. La lectura no detiene la captura. Los eventos de este bloque son ficticios y no usan datos sujetos a consentimiento de diario.

- Inspecciona el trabajo en `notification_center_qa/{uid}/roles/{mode}/items/{id}/email_outbox/urgent` desde un cliente administrativo del emulador. Los estados son `pending`, `retryable`, `failed`, `suppressed` y `captured`. El caso de prueba inyecta un fallo sintético y prueba el límite de tres intentos. Un error de Firestore no confirma una captura parcial.
- Inspecciona el mensaje simulado bajo el mismo aviso en `email_captures/urgent`. Contiene asunto y texto fijos, hora del aviso, referencia opaca y URL local de la ruta autenticada del perfil. La referencia no autoriza acceso ni se envía en la URL. Firestore deniega lectura y escritura directa a los clientes.
- Repite los comandos de «Campana QA y pruebas locales» tras exportar `ENABLE_NOTIFICATION_CENTER_30_URGENT_EMAIL_QA=true`. El caso de integración comprueba cola, reintentos, aislamiento y supresión. Chromium abre el enlace capturado sin sesión, verifica el paso por login y comprueba la campana como paciente y psicólogo.
- Para probar la compatibilidad de la bandeja con la cola desactivada, quita únicamente `ENABLE_NOTIFICATION_CENTER_30_URGENT_EMAIL_QA`, reinicia los emuladores y repite el comando de integración.

## Motor QA de recordatorios de revisión

Requiere las flags de bandeja y correo simulado, más `ENABLE_NOTIFICATION_CENTER_30_REMINDERS_QA=true`. `tickUrgentReminder30QA` es un punto de entrada interno por aviso. Solo procesa urgentes sintéticos que tienen vínculo verificable, correo encolado y destinatario psicólogo. Cada invocación usa una hora de evaluación del servidor, inyectable en QA. No se registra un cron ni se publica una ruta cliente. La bandeja sigue mostrando un solo aviso.

- El primer recordatorio vence a los 15 minutos del aviso. El segundo vence a la hora del aviso si el primero fue puntual. Si el primero se liquida tarde, el segundo se difiere hasta 45 minutos después de esa liquidación. Desde el segundo se programan intervalos de 4 horas a partir de la última captura o del agotamiento de sus reintentos. Cada pasada procesa como máximo un turno del mismo aviso y omite intervalos transcurridos. La captura inicial de correo y los recordatorios tienen sus propios registros.
- El trabajo de cada recordatorio reutiliza la captura simulada y se guarda bajo el aviso del perfil destinatario. Los clientes no tienen acceso directo a esos registros. Los errores sintéticos permiten hasta tres intentos por turno, separados por al menos un minuto. La captura, el recibo y el cursor de cadencia van en una transacción. El recibo conserva versión, vencimiento y hora evaluada, intentos y sello del servidor.
- Leer o abrir el aviso conserva la cadencia. Cada pasada vuelve a verificar el estado de revisión, la vinculación exacta y la autorización de ambos perfiles. Una revisión ganadora en la transacción, el bloqueo o la pérdida de acceso detienen el motor. El próximo tick registra el motivo y suprime un intento pendiente. Un recibo ya capturado se conserva como evidencia.

### Contrato de cadencia para el siguiente bloque

Por defecto se usa la versión reservada `default-v1`. Si existe `runtime_controls/notification_center_30_reminders`, su campo `version` apunta al documento `versions/{version}` bajo el mismo control. La versión contiene exactamente `version`, `firstMinutes` (5–60), `secondMinutes` (30–240 y mayor que el primero) y `repeatMinutes` (60–1440). Los minutos son enteros y el puntero debe coincidir con el documento. Si es inválido, el motor rechaza nuevos estados sin generar una captura. Cada estado fija una copia de la versión al primer tick autorizado. Publicar otra versión afecta a los avisos cuyo motor aún no arrancó. El puntero y las versiones son internos, con denegación por defecto para clientes.

Para reproducir, agrega `export ENABLE_NOTIFICATION_CENTER_30_URGENT_EMAIL_QA=true ENABLE_NOTIFICATION_CENTER_30_REMINDERS_QA=true` antes de los comandos de «Campana QA y pruebas locales». Repite el caso de integración tras reiniciar los emuladores con solo la flag de recordatorios apagada. Inspecciona `reminder_state/urgent`, `email_outbox/reminder-N` y `email_captures/reminder-N` bajo el aviso. Chromium abre la captura del recordatorio, exige autenticación y verifica que, tras confirmar la revisión en la campana del psicólogo, una nueva pasada no captura otro mensaje. El recorrido del paciente conserva su correo urgente inicial y carece de confirmación profesional.

## Cadencia compartida con LuremsAdmin

En el proyecto de emuladores `demo-lurems-followup`, la Web App puede leer la configuración del editor Admin con `ENABLE_NOTIFICATION_CENTER_30_ADMIN_CADENCE_QA=true`, además de las tres flags de bandeja, correo y recordatorios. Admin requiere su modo `notifications-qa` y las flags `ENABLE_NOTIFICATIONS_30_QA=true` y `ENABLE_NOTIFICATIONS_30_SHARED_QA=true`. Los clientes de Firestore no tienen acceso directo. El editor valida el rol de Admin y publica la versión y su puntero en una transacción.

- `notification_center_30_admin_qa/current` contiene el número entero `version`. Bajo ese documento, `versions/{version}` conserva `version, previousVersion, createdAt, actorUid, first, second, repeat`. Admin exige minutos enteros de 15–1425, 60–1440 y 240–1440 respectivamente, con al menos 15 minutos entre los primeros plazos. La primera versión confirma 15/60/240.
- La Web App guarda únicamente versión e intervalos en el aviso del psicólogo, en la transacción de creación. Un aviso previo sin política ni estado conserva 15/60/240 al ejecutarse en modo compartido. Los avisos con política o estado conservan su cadencia aunque se publique otra versión. Si aún no hay configuración compartida se usa 15/60/240. Un puntero incoherente, una versión ausente o inválida, o versiones sin puntero impiden crear ese nuevo aviso sintético con recordatorio sin escrituras parciales. Los avisos de paciente y las cadencias ya fijadas siguen operando.
- Con la flag de integración apagada, el editor local de Admin y el lector anterior de Web App conservan sus contratos independientes. No hace falta desplegar Functions ni reglas para el flujo vigente.

Para reproducir, prepara los dos checkouts y sus dependencias. Usa los comandos de «Campana QA y pruebas locales» con los emuladores compartidos, exporta `QA30_ADMIN_REPO` con la ruta absoluta al checkout de Admin y activa las flags de Web App indicadas arriba. El caso `tests/browser/notification-center-30-admin.spec.mjs` inicia el editor de Admin en loopback, usa Auth y Firestore del mismo emulador, publica dos versiones y abre la campana en la Web App como paciente y psicólogo. Ejecuta ese archivo con Playwright mientras Vite escucha en `127.0.0.1:5178`. No hace falta iniciar un servidor Admin manualmente para esa prueba.

## Proyección operativa para el lector Admin

La Web App produce documentos `notification_center_30_operations_qa/{reference}` en `demo-lurems-followup` con Auth, Firestore y Functions emulados. Requiere `ENABLE_NOTIFICATION_CENTER_30_OPERATIONS_QA=true` y la flag de bandeja. Las flags de correo y recordatorios siguen controlando sus propios flujos. Activa la proyección antes de generar avisos sintéticos y mantenla activa durante la prueba. La referencia UUID nace en el servidor por aviso y destinatario, y los reintentos conservan la misma. Los avisos anteriores no se proyectan retroactivamente.

El lector independiente debe consultar esta colección desde su servidor QA, volver a validar el rol Admin en cada petición y limitar la lectura a los campos descritos. Firestore deniega operaciones directas a todos los clientes, incluidos los que tienen claim Admin. El identificador del documento es la referencia que muestra la vista operativa. No aparecen IDs de cuenta, terapia o evento, nombres, texto, destinos, contenido del correo ni datos clínicos. La proyección se actualiza en la misma transacción que la acción correspondiente y solo admite las siguientes claves:

| Campo | Tipo y significado |
| --- | --- |
| `schemaVersion` | Entero `1`. |
| `priority`, `recipientRole` | `urgent\|important\|general` y `patient\|psychologist`. |
| `createdAt`, `updatedAt` | Firestore Timestamp del aviso y sello del servidor de la última transición proyectada. |
| `readAt`, `reviewedAt`, `reviewState` | Timestamps anulables de la primera lectura y primera revisión. Estado `not_applicable\|pending\|reviewed`. La revisión solo aplica a un urgente vinculado para el psicólogo. |
| `deliveryState`, `deliveryUpdatedAt` | `web_only\|pending\|retryable\|failed\|captured\|suppressed`. Timestamp del último resultado de correo **simulado**, o nulo antes del primer resultado. |
| `reminderState`, `reminderStopReason` | `not_applicable\|waiting\|active\|stopped`. La razón al detenerse es `already_reviewed\|authorization_changed\|notice_unavailable`; en otro caso es nula. La revocación se proyecta cuando el motor vuelve a comprobar el vínculo. |
| `remindersCaptured`, `lastReminderState`, `lastReminderCapturedAt` | Conteo de capturas confirmadas, resultado del último intento (`retryable\|failed\|captured\|suppressed` o nulo) y Timestamp anulable de la última captura. El correo inicial no cuenta como recordatorio. |
| `nextReminderAtMs` | Próxima evaluación en época Unix en milisegundos, incluidos reintentos, o nulo si aún no se calculó o está detenido. En el emulador, se basa en el reloj de cadencia inyectable. |

El lector es de solo lectura. La revisión sigue en el recorrido del psicólogo destinatario. Para probar el productor y la lectura de metadata en emuladores, vuelve a ejecutar `tests/notification-center-30.integration.test.mjs` con las flags de bandeja, correo, recordatorios y operaciones activas. Repite con la de operaciones apagada. El caso prueba la lectura de la colección por el SDK servidor, el rechazo de lectura y escritura de clientes por rol y la coherencia al leer, reintentar, revisar y revocar. El lector Admin está en LuremsAdmin.

### QA integrada de supervisión

Con ambos repositorios disponibles y las dependencias instaladas, usa únicamente los emuladores Auth, Firestore y Functions de `demo-lurems-followup`, con las reglas de Web App. Habilita las flags de bandeja, correo, recordatorios y operaciones, y exporta `QA30_ADMIN_REPO` con la ruta absoluta al checkout de LuremsAdmin. Ejecuta el caso siguiente con Vite de Web App escuchando en `127.0.0.1:5178` y las variables de emulador descritas arriba:

```sh
VITE_ENABLE_NOTIFICATION_CENTER_30_QA=true \
  node node_modules/@playwright/test/cli.js test tests/browser/notification-center-30-operations.spec.mjs
```

El caso inicia el panel Admin por separado en loopback, genera los avisos con el productor real y accede a la campana con cuentas sintéticas. Comprueba lectura, revisión, captura inicial y de recordatorios, reintentos, revocación, fechas, filtros, páginas y pérdida del rol Admin. Para repetir las regresiones de cadencias, habilita también `ENABLE_NOTIFICATION_CENTER_30_ADMIN_CADENCE_QA=true` y ejecuta `tests/browser/notification-center-30-admin.spec.mjs`. El caso `tests/notification-center-30.integration.test.mjs` verifica el acceso directo a Firestore por rol y la ausencia de proyección nueva con la flag de operaciones apagada.

Se probó el productor de Web App en `d17d1a9e0155877a6817639a0a055d9057db624c` con el lector de LuremsAdmin en `b5bc60f5cee19909c6ebc8e4e26c57a3bfac1416`. Pasaron los recorridos de supervisión y cadencia en escritorio y móvil, además del caso Admin `operations-check.mjs --firestore`. La revocación de terapia se preparó con un bloqueo sintético y se verificó al reevaluar los trabajos. Las pruebas usaron las reglas de Web App y las tres funciones locales. Quedan fuera la ejecución programada y la validación de índices en un entorno alojado.

## Ejecución periódica local de QA

En `demo-lurems-followup`, activa `ENABLE_NOTIFICATION_CENTER_30_SCHEDULE_QA=true` junto con las flags de bandeja, correo simulado y recordatorios. Usa el mismo entorno para el productor, Functions y el runner. La cola privada `notification_center_30_schedule_qa` se crea al generar nuevos avisos elegibles y guarda únicamente las referencias internas necesarias para revalidar al destinatario. Los avisos anteriores conservan su recorrido de QA manual. La proyección operativa sigue dependiendo de su propia flag.

Cada pasada examina los trabajos vencidos por `dueAtMs` y procesa una página de diez por defecto, con máximo de 25. `hasMore` informa si quedan trabajos de esa página temporal. Los trabajos procesados se retiran o cambian de fecha en la misma transacción que el resultado de captura y, si está activa, la proyección. Una pasada concurrente con una fecha obsoleta no repite la transición. El correo inicial y el primer recordatorio quedan separados por al menos un minuto si el runner arranca tarde. Los recordatorios atrasados avanzan según la cadencia persistida, sin reproducir intervalos pasados.

Un fallo simulado de entrega permite hasta tres intentos con un minuto entre ellos. Un error de infraestructura deja la transición sin confirmar y aplaza el trabajo. Tras tres errores de infraestructura queda en cuarentena local, fuera de la consulta de trabajos vencidos. El resumen de la ejecución muestra únicamente conteos. Las transacciones vuelven a comprobar si el destinatario sigue autorizado y si la revisión ya se confirmó. El estado operativo distingue la captura simulada de un intento fallido.

Desde una sesión con Auth, Firestore y Functions de Web App ya emulados en loopback, con `FUNCTIONS_EMULATOR=true`, `GCLOUD_PROJECT=demo-lurems-followup` y los hosts de emuladores exportados:

```sh
node functions/scripts/notification-center-30-schedule.js --once
node functions/scripts/notification-center-30-schedule.js
```

El segundo comando espera 60 segundos entre pasadas y se detiene con Ctrl+C. El proceso debe iniciarse explícitamente en QA local. No se registra una función programada ni se configura un transporte de correo. La combinación de flags apagada o un proyecto o hosts distintos bloquea el runner.

Ejecuta `tests/notification-center-30-schedule.integration.test.mjs` con la flag del runner activa y apagada. Para el navegador, activa además la proyección y ejecuta `tests/browser/notification-center-30-operations.spec.mjs --grep "periodic QA passes"` con el entorno de «QA integrada de supervisión». Los casos cubren límite, reintento, simultaneidad, cola sin duplicados, cuarentena, revisión y revocación. Se verifica la consulta por fecha en Firestore emulado. Los índices y un entorno Firebase QA alojado quedan sin validar.
