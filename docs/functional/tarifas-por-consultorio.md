# Tarifas por modalidad y consultorio (#19)

## Flujo
- En Configuración, cada psicólogo activo puede registrar hasta 12 consultorios propios: nombre, dirección profesional y tarifa por consultorio. Puede escoger también una tarifa online.
- Las tarifas son opciones activas, comerciales y versionadas del catálogo de Lurems. Esta función no permite crear importes, cambiar el reparto ni modificar la cuenta de cobro.
- En Agenda, una configuración guardada vincula cada nuevo bloque presencial con una sede activa y cada nuevo bloque remoto con su tarifa online. «Híbrido» queda como opción del perfil, no como bloque ambiguo en este flujo. Mantén solo ubicaciones profesionales que puedan mostrarse al ofrecer un horario.
- Antes de confirmar, el paciente ve modalidad, lugar y precio. La cotización se vincula al horario y la versión de la configuración. La reserva relee el horario y la tarifa dentro de su transacción y no acepta una cotización desactualizada.
- Las citas y pagos anteriores conservan su importe y condiciones. Los bloques creados antes del cambio conservan la tarifa de transición; para aplicar una tarifa por sede, ciérralos y abre bloques nuevos. Si se retira o se cambia la dirección de una sede, el sistema rechaza nuevas reservas con sus bloques obsoletos. Reprogramar un bloque pagado no cambia su sede, modalidad ni importe.

## Validación y activación
- Pruebas aisladas: guardar dos sedes y una opción online con tarifas distintas; verificar que solo el titular pueda guardar, que una tarifa de prueba no sea elegible, que otra tarifa o bloque invalide la cotización y que se conserve el importe de reservas previas.
- El frontend nuevo se activa únicamente con `VITE_ENABLE_LOCATION_PRICING=true`. En `main` y Vercel debe quedar desactivado mientras el backend no esté validado y disponible en un ambiente de pruebas. No activar contra Firebase de producción ni ejecutar cobros reales para QA.
- Preparar el entorno de homologación con el backend de esta rama y un catálogo ficticio. El despliegue de Vercel, por sí solo, no publica Cloud Functions ni habilita esta funcionalidad.
