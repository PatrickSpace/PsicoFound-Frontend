# Diario manual · #28, bloque 1

La ruta de Registro emocional reutiliza el selector de terapia y el consentimiento del diario de #17. El paciente elige la terapia cuando hay varias activas. Si solo hay una activa, aparece seleccionada. Las terapias cerradas se pueden consultar desde la vista del paciente. Cada entrada admite varias emociones con intensidad de 1 a 10. La nota, las etiquetas, el nivel de energía y el sueño son opcionales. No hay límite de entradas ni operaciones de pago.

Las entradas nuevas se guardan en `therapy_diary_entries`, separadas de los registros anteriores de `emotional_checkins`. La vista une ambos formatos por terapia sin migrar datos. Las reglas permiten lectura directa del registro nuevo a su titular en QA y deniegan escrituras directas. El profesional consulta mediante la función de #17, que comprueba la vinculación actual y el consentimiento de esa terapia en cada página. El retiro de acceso cubre ambos formatos. Las entradas nuevas no se copian al historial general ni a otra terapia. Esta decisión preserva un ámbito distinto para futuros permisos de IA.

## Validación aislada

Activa `ENABLE_DIARY_28_QA=true` en Functions y `VITE_ENABLE_DIARY_28_QA=true` en el cliente, junto con las flags de #17 y sus controles del proyecto demo. La función valida además emuladores de Auth y Firestore de loopback. Mantén estas flags apagadas fuera de QA.

- `tests/diary28.integration.test.mjs` cubre escritura y lectura por terapia, reintentos, campos omitidos, registros previos, acceso cruzado, consentimiento, retiro y cierre.
- `tests/browser/diary28.spec.mjs` usa Registro emocional de paciente y profesional en Firefox de escritorio y móvil.
- Ejecuta ambas pruebas con los scripts aislados que acompañan el bundle. No se requiere API externa.

## Edición y archivo

El paciente puede corregir entradas del formato nuevo en una terapia activa. Cada edición o archivo requiere la versión que se mostraba al paciente. Una transacción registra la versión anterior, la acción, el actor y la fecha antes de guardar el cambio. Las revisiones son de auditoría interna y las reglas impiden su lectura directa. Los registros antiguos conservan sus datos y se muestran en modo de consulta.

Archivar conserva la entrada en la vista «Archivados» del paciente y la retira de los indicadores y de la lectura clínica ordinaria. Los contextos futuros deberán usar exclusivamente entradas vigentes bajo su propio permiso. El permiso de diario de #17 por sí solo no autoriza contextos de IA.

## Compatibilidad antes de publicar

`tests/browser/diary28-compat.spec.mjs` se ejecuta con el frontend candidato compilado y un emulador que carga las Functions y las reglas del padre del commit de implementación. Las flags de privacidad y de #28 están apagadas. Recorre el diario anterior de paciente y profesional y comprueba que una URL o una entrada en almacenamiento local no habilita el formulario nuevo. También comprueba la denegación de lecturas y escrituras directas y que la interfaz no depende del callable de edición ni de la colección nuevos.
