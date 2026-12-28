# Base de QA aislada para Iri

Web App conserva su codebase `default` y Admin conserva `lurems-admin`. El bloque de QA usa `functions-qa/`, codebase `lurems-qa`, callable `qaFoundationTest` en `southamerica-east1` y la base existente `(default)`. Su configuración independiente `firebase.qa.json` contiene solo Functions. El selector previsto es `--config firebase.qa.json --project psicosaas-3c819 --only functions:lurems-qa:qaFoundationTest`.

El modo local admite el proyecto demo y exige emuladores de Auth y Firestore enlazados a loopback. Tanto en local como en el modo alojado, el callable solo usa `qa_foundation_receipts/{uid}` en `(default)`; el UID viene de Auth y la ruta no es configurable por el cliente. El endpoint requiere correo verificado, UID sintético `qa-…` y coincidencia exacta entre el claim `luremsQaRole` y `LUREMS_QA_ALLOWLIST_JSON`. Las acciones `status` y `record` operan sobre un recibo fijo y repetible por UID. El recibo almacena versión y hora de servidor. Los roles QA disponibles son `patient`, `psychologist` y `operator`.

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

Repite la ejecución con `LUREMS_QA_FOUNDATION_ENABLED=false` para probar el rechazo. El emulador carga las reglas de Firestore del repositorio y comprueba por REST que un cliente autenticado no puede leer ni escribir directamente un recibo en `(default)`.

## Antes de habilitar la ruta remota

El modo alojado queda apagado por defecto. Solo admite la configuración Firebase de `psicosaas-3c819` sin emuladores y exige `LUREMS_QA_FOUNDATION_ENABLED=true` y `LUREMS_QA_HOSTED_FOUNDATION_ENABLED=true`. Para habilitarlo posteriormente, verificar:

1. La identidad de runtime ya prevista en el código y sus permisos efectivos. La ruta fija aísla las operaciones de este callable. Firestore Admin se rige por IAM, por lo que las reglas de cliente y el código no establecen una barrera IAM por colección en la base compartida. Comprobar previamente la denegación directa de clientes con las reglas vigentes. [Reglas de Firestore](https://firebase.google.com/docs/firestore/security/get-started)
2. El ID real de la app de QA en `LUREMS_QA_HOSTED_APP_ID`, con App Check válido, y las cuentas sintéticas expresamente autorizadas. `LUREMS_QA_HOSTED_ALLOWLIST_JSON` es un mapa de UID sintético a `{ "role": "...", "email": "..." }`. El correo debe estar verificado y coincidir exactamente; Auth debe acreditar también los claims `luremsHostedQa: true` y `luremsQaRole`. La lista local no tiene efecto en el modo alojado.
3. Tras autorización de despliegue, probar con una cuenta QA y otra no permitida. La primera solo puede consultar o registrar su propio recibo sintético; la segunda debe quedar denegada. Probar dos registros consecutivos y verificar que conservan la misma marca de tiempo en el documento de prueba.
