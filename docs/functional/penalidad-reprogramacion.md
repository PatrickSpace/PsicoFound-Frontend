# Penalidad por reprogramación tardía (#23)

Para una reprogramación que solicita el paciente, comparar la hora de la solicitud con la hora de inicio de la cita original:

| Modalidad reservada | Anticipación mínima sin penalidad | Penalidad con menos anticipación |
| --- | ---: | ---: |
| Online | 24 horas | 30 % del precio original de la cita |
| Presencial | 48 horas | 100 % del precio original de la cita |

En el corte exacto no hay penalidad. Se calcula en céntimos de sol a partir del importe de la reserva, no de una tarifa nueva. No se redondea hacia arriba. Una cita ya iniciada, una modalidad híbrida no resuelta o un importe no verificable se deriva a revisión. Este cálculo no define reglas para cancelaciones, inasistencias o cambios iniciados por el profesional.

## Saldo y diferencia aprobados

Para una reprogramación del mismo servicio y sede, conservar el precio original. Del importe efectivamente pagado, descontar la penalidad y aplicar el saldo a la cita reprogramada. Sobre una cita de S/100, si la reprogramación es tardía, el pago adicional sería S/30 online o S/100 presencial. Sin penalidad, el saldo cubre la cita al mismo precio. Si el pago original no puede verificarse, no mostrar un saldo utilizable.

## Liquidación aprobada

El psicólogo recibe el **100 % de la penalidad**, sin comisión para Lurems sobre esa parte. La nueva cita mantiene el reparto normal. Ejemplo con cita online de S/100, reprogramación tardía y reparto normal 70/30: tras aplicarse S/70 de saldo y cobrarse S/30 de diferencia, quedan S/70 para el psicólogo por la cita, S/30 para Lurems por la cita y S/30 adicionales para el psicólogo por la penalidad. La última cantidad se registra por separado: no duplicar la obligación de la sesión ni cambiar el recibo original.

## Alcance técnico

Ejercicio de punta a punta con pagos ficticios, restringido a un emulador Firebase de proyecto `demo-*`. Requiere `ENABLE_RESCHEDULE_PENALTY_PREVIEW=true` en funciones y `VITE_ENABLE_RESCHEDULE_PENALTY_PREVIEW=true` junto a los emuladores de Vite. La agenda muestra el detalle y prepara un bloqueo del nuevo horario sin mover la cita anterior. Al confirmar la prueba, mueve la cita simulada, conserva intacto el pago original y registra la penalidad en una colección de QA, separada de las transferencias. Se puede abandonar el intento; si expira, se libera al reabrir el diálogo o confirmar fuera de plazo. No se envían cobros o transferencias reales y el flujo normal sigue sin cambios.

Para habilitar cobro real, Mercado Pago debe confirmar una operación adicional por la diferencia antes de mover la cita. Quedan por implementar y verificar el adaptador y su conciliación (confirmaciones duplicadas o tardías, devoluciones y contracargos), la liberación automática de bloqueos vencidos y la liquidación del importe confirmado en el flujo financiero normal. No aplicar retroactivamente a reservas existentes.
