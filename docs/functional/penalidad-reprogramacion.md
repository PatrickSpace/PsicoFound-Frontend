# Penalidad por reprogramación tardía (#23)

Para una reprogramación que solicita el paciente, comparar la hora de la solicitud con la hora de inicio de la cita original:

| Modalidad reservada | Anticipación mínima sin penalidad | Penalidad con menos anticipación |
| --- | ---: | ---: |
| Online | 24 horas | 30 % del precio original de la cita |
| Presencial | 48 horas | 100 % del precio original de la cita |

En el corte exacto no hay penalidad. Se calcula en céntimos de sol a partir del importe de la reserva, no de una tarifa nueva. No se redondea hacia arriba. Una cita ya iniciada, una modalidad híbrida no resuelta o un importe no verificable se deriva a revisión. Este cálculo no define reglas para cancelaciones, inasistencias o cambios iniciados por el profesional.

## Alcance de esta entrega
El cálculo y los casos de borde están preparados para pruebas, pero todavía no se incorporan al flujo de reprogramación ni generan cobros. Hoy la aplicación mueve la cita conservando el pago cuando la política vigente lo permite. Antes de conectar la nueva regla hay que definir cómo se aplica al importe de la cita reprogramada, qué hacer con un pago no confirmado y qué se muestra al paciente para que acepte el importe antes de confirmar. No recalcular ni aplicar la regla retroactivamente a reservas existentes.
