# Evolución emocional y notas privadas · QA de #28

Desde Registro emocional, el paciente consulta su diario activo, incluidas sus entradas privadas, y filtra por 7 días, 30 días o todo el historial. Los gráficos describen frecuencia e intensidad media por emoción. Los archivados están en su vista separada. Las entradas modernas son privadas en esta fase hasta que el paciente elige los campos que comparte. Además debe estar vigente el permiso de la terapia de #17. Las entradas del formato anterior conservan el permiso por terapia y siguen en consulta.

La vista profesional empieza desde la última sesión realizada de esa terapia. Si falta una sesión con fecha comprobable, usa todo lo autorizado. Puede seleccionar 7 días, 30 días y todo el historial. Fecha de sesión y revisiones de permiso se calculan en servidor. El listado y los gráficos usan la misma proyección. El cursor de las páginas del diario se deriva de entradas autorizadas.

Las notas del profesional se guardan separadas por autor, terapia, entrada y versión. La lectura y escritura verifican el vínculo y los permisos actuales. Archivar, editar o revocar el acceso limita la consulta desde el diario. El registro propio del profesional queda reservado para la política clínica y legal de retención. La función almacena solo el texto escrito por el profesional y no copia campos del diario, envía mensajes al paciente ni incorpora notas a IA.

## Aislamiento

Servidor y cliente requieren las flags de #17 y del diario manual, además de `ENABLE_DIARY_EVOLUTION_QA` y `VITE_ENABLE_DIARY_EVOLUTION_QA`, respectivamente. El servidor comprueba el proyecto demo y sus emuladores locales. Prueba `tests/diary-evolution.integration.test.mjs` en Auth, Functions y Firestore emulados y `tests/browser/diary-evolution.spec.mjs` en escritorio y móvil. La prueba de API incluye entradas privadas que superan una página, filtrado de campos, autoría, acceso directo denegado, revisión obsoleta, archivo y revocación.

Reutiliza la regresión de diario #28 y privacidad #17 con evolución apagada. La prueba `tests/browser/diary28-compat.spec.mjs` usa el frontend compilado con flags apagadas y las Functions y reglas del diario previo.
