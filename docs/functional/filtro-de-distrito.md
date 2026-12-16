# Filtro por distrito en recomendaciones (#20)

- En Configuración, el psicólogo puede guardar el distrito de cada consultorio junto a su dirección profesional. El distrito es opcional. Los horarios presenciales nuevos de una sede con distrito se pueden encontrar por ese distrito.
- El paciente puede filtrar las recomendaciones presenciales por el nombre del distrito, sin compartir su ubicación ni cambiar las respuestas de la encuesta. El filtro no se ofrece en el flujo remoto o de apoyo inmediato.
- El servidor filtra por horarios futuros de una sede publicada, vigente y con una tarifa comercial activa **antes** de aplicar el máximo de cinco resultados. No cambia el orden de afinidad existente. Abrir la reserva desde una búsqueda mostrará solo los horarios ofrecidos por ese filtro.
- No se agregan mapa, geolocalización, servicios de terceros ni inferencia de distrito desde una dirección. Completar el distrito en sedes existentes y recrear horarios de prueba para incluirlos. El resultado por defecto no cambia si no se aplica ningún filtro.
- El filtro comparte la activación de #19 para QA (`VITE_ENABLE_LOCATION_PRICING=true` y backend correspondiente). No está habilitado en Firebase de producción.
