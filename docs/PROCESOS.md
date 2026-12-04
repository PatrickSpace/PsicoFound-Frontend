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
