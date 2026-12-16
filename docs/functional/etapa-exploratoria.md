# Primera sesión y etapa exploratoria (#22)

Una nueva terapia iniciada por el paciente empieza en **Exploración** cuando se habilita la funcionalidad. Antes de reservar, el paciente ve que la cita es exploratoria, su modalidad, la sede si corresponde y la tarifa. Pueden agendarse más sesiones exploratorias: no hay una cantidad fija ni un diagnóstico automático.

El psicólogo asignado cierra esa etapa desde el detalle de la terapia, tras registrar al menos una sesión exploratoria como realizada y resolver las citas abiertas. Ingresa el tipo o enfoque acordado sin notas clínicas. La etapa cambia a **Terapia regular**. El estado operativo (activa, pausada o cancelada) es independiente para no alterar acceso, seguimiento ni la regla de una terapia activa. Las terapias anteriores mantienen su etapa implícita regular y sus registros no se migran.

Se seleccionan dos importes distintos del catálogo vigente para cada consultorio y otros dos para online si se ofrece. No se calcula un porcentaje ni se impone que la exploratoria sea más barata. Al cotizar y reservar se verifica en servidor la sede, el horario y la etapa real de esa terapia; si cambia cualquiera, se pide cotizar de nuevo. Si no hay una tarifa exploratoria válida, no se presta una tarifa regular en su lugar. Las reservas existentes conservan su importe, la modalidad y la sede acordadas.

## QA

Habilitar únicamente en un entorno aislado: `ENABLE_EXPLORATORY_SESSIONS=true` en Functions y `VITE_ENABLE_LOCATION_PRICING=true`, `VITE_ENABLE_EXPLORATORY_SESSIONS=true` en el frontend. Usar datos y pagos simulados. Verificar precio exploratorio/regular por sede y online, cita realizada antes de avanzar, reintento sin doble registro y rechazo de acceso a otro profesional. No habilitar en el Firebase real desde este cambio.
