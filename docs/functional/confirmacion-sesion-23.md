# Confirmación de sesión #23

En QA local, el cierre queda en `pending_confirmation` hasta que el paciente confirme o reclame. Las 48 horas delimitan los recordatorios y no equivalen a confirmación. El paciente puede responder después del plazo. La misma terapia permanece bloqueada para nuevas reservas y pagos mientras el cierre esté pendiente o en revisión.

Con evidencia compatible de ambas presencias y confirmación expresa, el cierre pasa a `eligible`, con `reason: patient_confirmed` y `patientDecision.action: confirm`. Una disputa o evidencia insuficiente pasa a `review_required` y mantiene la retención. La presencia no equivale a una sesión realizada.

Para Admin y liquidaciones, `eligible` con `reason: window_expired` y sin confirmación expresa ni resolución autorizada debe mantenerse retenido. Es un estado heredado y no prueba realización. La decisión y la evidencia deben volver a validarse antes de cualquier elegibilidad. Este cambio no migra registros.

El runner local devuelve `nextCursor` cuando hay otra página. En ejecución periódica conserva el cursor en memoria. Para repetir `--once`, entregar el cursor devuelto mediante `--cursor=<JSON>` hasta que `hasMore` sea falso. Una página sin avance produce error en vez de devolver el mismo cursor. Los fallos se vuelven a intentar en el siguiente barrido completo. El runner solo funciona con flags y emuladores QA.
