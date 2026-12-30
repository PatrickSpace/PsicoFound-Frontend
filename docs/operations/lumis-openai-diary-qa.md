# OpenAI en el diario emocional de QA

El callable `manageAiDraft28` declara el secreto existente `OPENAI_API_KEY`.
Con `ENABLE_AI_OPENAI_TRANSPORT_28_QA` apagada usa el flujo de QA anterior
sin consultar el secreto. Cuando está encendida, el handler requiere la
política de tarifa en `OPENAI_DIARY_TARIFF_28_QA_JSON` y lee el secreto solo
cuando el contexto autorizado y la reserva permiten enviar la solicitud.
La función sigue restringida a emuladores demo. `ENABLE_AI_REAL_PROVIDER_28`
permanece bloqueada. Verificar el acceso efectivo al secreto forma parte de
una activación futura y no se comprobó en este bloque.

El transporte acepta únicamente los endpoints fijos `responses` y
`responses/input_tokens` de `api.openai.com`. Usa `fetch` del runtime,
`Authorization` desde el getter del secreto, timeout, `redirect:error` y
ningún reintento. El mensaje del turno y la instrucción fija no incluyen
el historial de otras terapias. La solicitud de generación utiliza
`store:false`, salida máxima 96 y razonamiento `low`. El coste de conteo debe
estar explícitamente aprobado en la política, incluyendo si su importe es
cero. Los valores de las pruebas son exclusivamente sintéticos.

La reserva de QA cubre hasta 2000 tokens de entrada y 96 de salida más el
coste de conteo configurado. El contador y la generación reciben el mismo
modelo, instrucciones e input. La autorización se revisa de nuevo entre ambas
solicitudes y antes de guardar. Un fallo posterior al envío conserva la reserva
para conciliación. El circuito de crisis mantiene la respuesta fija y reserva
separada. No se enviaron datos al proveedor real.

La prueba `tests/ai-openai-http-28.integration.test.mjs` ejercita el callable
HTTP con Auth, Firestore y Functions emulados. Una sustitución local de `fetch`
valida las dos URLs, el bearer ficticio, el timeout, redirects y el cuerpo.
Las pruebas unitarias verifican que la bandera apagada y una clave vacía no
invocan la red. La suite prepara datos sintéticos en su propia instancia.

Antes de activar cualquier uso real siguen pendientes un catálogo confiable y
vigente de modelo, tarifa, FX, impuestos y coste del conteo, la conciliación
operativa de facturas inciertas y la revisión clínica y de privacidad. La
estimación de preflight usa una cota configurada de 2000 tokens. Falta probar
que el coste del conteo y cualquier variación del proveedor quedan cubiertos
por esa reserva y verificar el acceso del runtime al secreto existente.

Para ejecutar la prueba HTTP en un emulador propio, iniciar Functions con
`NODE_OPTIONS=--require=<ruta-absoluta>/tests/helpers/openai28-fake-fetch.cjs`,
`OPENAI_API_KEY=synthetic-key` y una política sintética explícita, además de
las banderas QA del diario y Lumis. El mock intercepta exclusivamente los dos
endpoints de OpenAI y rechaza otros hosts de OpenAI. La prueba se ejecutó con
Auth 9099, Firestore 8080, Functions 5001 y proyecto `demo-lurems-followup`.
No ejecutar el fixture contra una instancia compartida, ya que reinicia la
base de su proyecto demo.

## Entrada definitiva preparada

`manageEmotionalDiaryAi` declara el secreto existente y usa la bandera
`ENABLE_EMOTIONAL_DIARY_AI`, apagada por defecto. Fuera de los emuladores
demo devuelve un error cerrado incluso encendida,
porque el libro, la autorización y la reconciliación reales aún no están
conectados. En demo delega en el núcleo QA, sin invocar el callable QA.
La prueba emulada verifica que la bandera apagada rechaza la
entrada sin crear un borrador ni una operación de Lumis, y que el flujo QA
previo conserva su comportamiento simulado.

La entrada definitiva puede delegar en el núcleo de QA exclusivamente con
emuladores demo, bandera propia ON, libro y proveedor sintético de QA activos.
Rechaza expresamente el transporte OpenAI y el proveedor real: no lee claves ni
hace llamadas de proveedor. Reutiliza las colecciones `therapy_ai_drafts_qa`,
`therapy_lumis_qa` y `lumis_usage_qa`, que no constituyen un libro productivo.
Sin un almacén, conciliación, tarifa y controles de privacidad productivos
aprobados, la ruta de producción permanece cerrada incluso con su bandera ON.
