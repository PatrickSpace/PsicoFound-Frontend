# Penalidad por reprogramación tardía (#23)

Para una reprogramación que solicita el paciente, comparar la hora de la solicitud con la hora de inicio de la cita original:

| Modalidad reservada | Anticipación mínima sin penalidad | Penalidad con menos anticipación |
| --- | ---: | ---: |
| Online | 24 horas | 30 % del precio original de la cita |
| Presencial | 48 horas | 100 % del precio original de la cita |

En el corte exacto no hay penalidad. Se calcula en céntimos de sol a partir del importe de la reserva, no de una tarifa nueva. No se redondea hacia arriba. Una cita ya iniciada, una modalidad híbrida no resuelta o un importe no verificable se deriva a revisión. Este cálculo no define reglas para cancelaciones, inasistencias o cambios iniciados por el profesional.

## Saldo y diferencia aprobados

Para una reprogramación del mismo servicio y sede, conservar el precio original. Del importe efectivamente pagado, descontar la penalidad y aplicar el saldo a la cita reprogramada. Sobre una cita de S/100, si la reprogramación es tardía, el pago adicional sería S/30 online o S/100 presencial. Sin penalidad, el saldo cubre la cita al mismo precio. Si el pago original no puede verificarse, no mostrar un saldo utilizable.

## Alcance técnico

Vista previa de solo lectura en agenda con precio, penalidad, saldo y diferencia. Requiere un emulador Firebase con proyecto `demo-*`, `ENABLE_RESCHEDULE_PENALTY_PREVIEW=true` en funciones y `VITE_ENABLE_RESCHEDULE_PENALTY_PREVIEW=true` junto a los emuladores de Vite. No cambia citas ni llama al proveedor de pago. El flujo normal de reprogramación sigue sin cambios.

Para el cobro, Mercado Pago debe confirmar una operación adicional por la diferencia antes de mover la cita, sin alterar el recibo anterior. Si el pago adicional se abandona, conservar la cita original y liberar la disponibilidad temporal; conciliar pago tardío y contracargos sin duplicar la penalidad ni liquidaciones. Falta definir quién recibe la penalidad retenida y verificar el flujo completo en QA. No aplicar retroactivamente a reservas existentes.
