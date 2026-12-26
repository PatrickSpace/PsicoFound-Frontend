# Base de QA aislada para Iri

Web App conserva su codebase `default` y Admin conserva `lurems-admin`. La base nueva usa `functions-qa/`, codebase `lurems-qa`, callable `qaFoundationTest` en `southamerica-east1` y la base nominal `lurems-qa`. Su configuración independiente `firebase.qa.json` contiene solo Functions. El selector previsto es `--config firebase.qa.json --project psicosaas-3c819 --only functions:lurems-qa:qaFoundationTest`.

Hoy el servidor solo admite el proyecto demo local y exige emuladores de Auth y Firestore enlazados a loopback. El endpoint requiere correo verificado, UID sintético `qa-…` y coincidencia exacta entre el claim `luremsQaRole` y `LUREMS_QA_ALLOWLIST_JSON`. Las acciones `status` y `record` operan sobre un recibo fijo y repetible por UID. El recibo almacena versión y hora de servidor. Los roles QA disponibles son `patient`, `psychologist` y `operator`.

## Reproducir en local

```sh
npm --prefix functions-qa ci
npm --prefix functions-qa run lint
npm --prefix functions-qa test
export GCLOUD_PROJECT=demo-lurems-qa-foundation
export LUREMS_QA_FOUNDATION_ENABLED=true
export LUREMS_QA_ALLOWLIST_JSON='{"qa-patient":"patient","qa-psychologist":"psychologist","qa-operator":"operator","qa-mismatch":"patient","qa-unverified":"patient","qa-no-claim":"patient"}'
firebase emulators:exec --config firebase.qa.emulator.json --project demo-lurems-qa-foundation --only auth,firestore,functions "node --test functions-qa/test/foundation.integration.cjs"
```

Repite la ejecución con `LUREMS_QA_FOUNDATION_ENABLED=false` para probar el rechazo. La configuración de emuladores carga las reglas de denegación y la prueba comprueba por REST el rechazo directo de clientes autenticados en la base nominal.

## Antes de habilitar la ruta remota

1. Verificar acceso de despliegue a `psicosaas-3c819`, una base `lurems-qa` vacía con reglas que denieguen acceso directo y la identidad sin claves `lurems-qa-runtime@psicosaas-3c819.iam.gserviceaccount.com`. Limitar su permiso efectivo al recurso `projects/psicosaas-3c819/databases/lurems-qa` y verificar por IAM que la identidad carezca de acceso a `(default)`. [Acceso de Firestore por base de datos](https://docs.cloud.google.com/firestore/native/docs/manage-databases#configure_per-database_access_permissions)
2. Aprovisionar las identidades sintéticas de Iri con claim y lista de permitidos de servidor, y verificar App Check para las aplicaciones QA autorizadas. Comprobar revocación y denegación a cuentas normales.
3. Solo después, añadir la habilitación remota en un cambio revisable y una vista QA en Web/Vercel que llame exclusivamente a endpoints Test. Probar el recibo antes de conectar cualquier recorrido de #23. El código de este bloque rechaza todas las llamadas alojadas.
