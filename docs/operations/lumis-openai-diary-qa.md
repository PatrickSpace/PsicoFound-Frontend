# OpenAI en el diario emocional

El candidato conecta el transporte inyectado de QA al handler
`manageAiDraft28` y al libro existente. La bandera local
`ENABLE_AI_OPENAI_TRANSPORT_28_QA` exige un transporte explícito. El callable
desplegable carece de ese transporte y no tiene acceso al secreto.
`ENABLE_AI_REAL_PROVIDER_28` sigue siendo una condición de bloqueo.

El handler utiliza las comprobaciones existentes de titularidad, consentimiento
y estado de terapia. Reserva y reclama el coste máximo antes de enviar el
mensaje del turno. El transporte recibe el mensaje y una instrucción fija,
sin el historial ni el resto del contexto. La respuesta se vincula al recibo
y el uso efectivo se concilia con la tarifa de la reserva. La transacción
revalida la autorización antes de guardar. Una respuesta descartada con uso
conocido se registra como coste observado, sin débito al paciente. Un fallo
de transporte o de evidencia mantiene la reserva y la recuperación cambia
el estado a `billing_unknown`. Un reintento del mismo turno no reenvía la
solicitud. El circuito de crisis utiliza su respuesta fija y su propia reserva.

Las pruebas usan un modelo, tarifa, moneda e impuestos ficticios. Para abrir
el tráfico real hacen falta un catálogo de confianza con modelo exacto,
tarifas verificadas y vigentes, FX e impuestos aplicables, y verificar una
cota de entrada del proveedor. La estimación de entrada de QA consiste en
bytes del cuerpo más un margen y no acredita esa cota real. También queda
pendiente conectar la resolución de facturas inciertas a evidencia operativa,
aprobar el alcance clínico y de privacidad y verificar que el secreto por
nombre `OPENAI_API_KEY` pueda vincularse a esa función. No se necesita
transferir su valor. El coste real de un smoke depende de esos parámetros.

La prueba enfocada está en `tests/ai-draft-28.integration.test.mjs`, caso
`OpenAI QA joins authorized draft, ceiling and observed usage`. Crear y
consultar el borrador pasa por el callable HTTP. Para inyectar el transporte,
el paso de envío invoca el mismo handler dentro del proceso de pruebas con
identidad verificada por Auth emulado. Usar emuladores propios del proyecto
`demo-lurems-followup`. Las pruebas de esta suite preparan y reinician datos
sintéticos en su instancia.
