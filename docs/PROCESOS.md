# Procesos de trabajo · Lurems Web App

Alcance: la app autenticada `app.lurems.lat`. No aplicar automáticamente los procedimientos de la Landing ni del CRM.

| Proceso | Cómo abordarlo | Qué entregar |
| --- | --- | --- |
| Incidencia | Acota entorno, módulo, impacto y comportamiento esperado. Reproduce sin datos reales, confirma la causa, aplica el cambio mínimo y comprueba la recuperación y la regresión. | Pasos reproducidos, versión corregida, evidencia y limitaciones. |
| Mejora o cambio grande | Define objetivo y criterios. Para un cambio de flujo principal, permisos, datos, pagos o integraciones, diseña alternativas y pide aprobación al plan antes de implementar. | Plan y riesgos; después, candidato, pruebas y revisión integral. |
| Análisis, auditoría o QA | Define pregunta, entorno, datos permitidos y criterios previos. Trabaja en solo lectura salvo autorización específica. Para análisis financiero, declara supuestos y separa datos observados de estimaciones. | Hallazgos, evidencia, riesgos, limitaciones y acciones sugeridas. |
| Tarea general | Atiende el pedido directamente; no lo fuerces a un proceso especializado. | Respuesta o entrega proporcional a la tarea. |

En pruebas de rutina usa emuladores y datos sintéticos. Una prueba manual que necesite Firebase de producción o una Cloud Function ejecutada localmente sigue la guía privada y se limita al caso autorizado. No escribas registros, envíes correos ni dispares pagos sin aprobación específica. Verifica el commit candidato y sigue `docs/operations/pilot-release.md` para una publicación autorizada. Un push a `main` puede activar Vercel: no lo uses como prueba. Validación funcional y autorización de publicación son estados distintos; el flujo de Slack y la autorización aplicable se consultan en la guía privada.

Cuando una incidencia llega por el canal de Slack aprobado, conserva el hilo como referencia: confirma recepción, comunica avances y bloqueos, comparte el candidato para validación y registra el cierre. La identidad del reportante autorizado, el canal y los detalles de seguimiento se consultan en la guía privada. No actives automatizaciones ni envíes avisos por el solo hecho de documentar este flujo.

## Ramas, revisión final y publicación

1. **Rama de trabajo.** Prepara y prueba el cambio en una rama separada. No incluyas avisos temporales ni datos de prueba en una versión que vaya a producción.
2. **`main`: revisión final.** Integra el candidato aquí cuando esté listo para la revisión final. Usa el enlace estable del proyecto Vercel (`https://psico-found-frontend.vercel.app`); anota el SHA que se está revisando. En Vercel, la etiqueta «Production» de ese despliegue interno no significa que el cambio se haya publicado en el dominio oficial de Lurems. Compartir el enlace no equivale a aprobar ni publicar.
3. **`producción`: versión aprobada para publicar.** Solo promociona aquí el SHA exacto validado y que tenga autorización explícita de publicación conforme a la guía privada. Si cambió el candidato, valida de nuevo. Si `main` acumuló cambios no aprobados, no lo promociones completo. Al crear la rama desde `main`, no se certifica que ese commit ya sea la versión servida por Firebase.
4. **Firebase Hosting:** publica desde `producción` únicamente lo que se aprobó, en `app.lurems.lat` (sitio `luremsapp`, proyecto `psicosaas-3c819`) y verifica el resultado. Crear o actualizar la rama no sustituye la autorización ni el despliegue. No publiques Functions, reglas, índices ni otros recursos sin su propia aprobación.

El frontend de Vercel no aísla los datos si apunta al Firebase real. Usa datos sintéticos para pruebas de rutina; solo usa cuentas y registros de QA autorizados cuando una validación requiera producción. Registra el SHA aprobado, el SHA publicado, la verificación en el dominio oficial y cualquier diferencia de configuración. No autorices dominios nuevos ni desactives protecciones de Firebase como parte de una prueba ordinaria.

## Enlaces para cada entorno

- [Revisión final en Vercel, rama `main`](https://psico-found-frontend.vercel.app/). Usa este enlace estable para la validación final. Antes de enviarlo, comprueba que corresponde al SHA candidato. Un preview con URL por commit puede servir para revisar un cambio aislado, pero no sustituye el enlace estable para la aceptación final.
- [Producción en Firebase Hosting](https://app.lurems.lat/). Verifícala solo después de publicar el SHA autorizado desde `producción`.
- GitHub: [`main`](https://github.com/PatrickSpace/PsicoFound-Frontend/tree/main) y [`producción`](https://github.com/PatrickSpace/PsicoFound-Frontend/tree/producci%C3%B3n).
- Para la Web App, verifica [Google en la página de acceso](https://psico-found-frontend.vercel.app/login), [Términos de uso](https://psico-found-frontend.vercel.app/terminos) y [Política de privacidad](https://psico-found-frontend.vercel.app/privacidad). Un HTTP 200 solo confirma que la ruta abre: comprueba que se vea el documento y que Google no dé un error de dominio. Usa una cuenta de QA autorizada para completar el acceso y registra el error exacto si no funciona. No guardes credenciales en la guía.

## Registro de prueba excepcional: 4 de diciembre de 2026

Patrick autorizó una prueba de principio a fin con un aviso visual. Primero se validó en el enlace estable de Vercel. Después se publicó solo el aviso «Prueba de incidencia · Web App» sobre la versión que ya servía Firebase Hosting en `app.lurems.lat`, sin promocionar `main` ni modificar la rama `producción`. Se conservaron los demás archivos y la configuración de Hosting. No hubo cambios de Functions, Firestore, permisos ni datos.

Tras la validación de Patrick, se restauró la versión estable anterior y se verificó que el dominio público ya no servía el aviso. **Prueba cerrada.** Esto documenta una excepción puntual, no una autorización reutilizable. El flujo normal sigue siendo validar en Vercel desde `main` y publicar en Firebase desde `producción` solo la versión exacta aprobada. No promociones los avisos de prueba como parte de una entrega real.
