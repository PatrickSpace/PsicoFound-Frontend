# Contrato sintético de identidad peruana (QA)

## Inventario existente

El onboarding valida la edad declarada mediante `assertEligible`; no autentica un DNI. `patientIdentity36` contiene un flujo de verificación simulado, consentimiento y un gate de encuesta/reservas limitado al proyecto de emulador `demo-lurems-followup`; su callback y su revisión excepcional en Admin también son QA. El callback simulado verifica nodos de documento, vida y rostro, y usa evidencia sintética separada para el registro. Ninguno de estos componentes constituye una integración productiva con Didit o RENIEC. No se ha modificado el proceso existente.

## Contrato añadido

`diditNormalized36Qa` es una función pura, aislada y sin llamada de red, escritura, registro ni endpoint. Solo se habilita explícitamente para el proyecto de emulador con `ENABLE_DIDIT_NORMALIZED_36_QA=true`; por defecto devuelve `disabled`. No está conectada al gate de encuesta ni valida la autenticidad de un proveedor. Las señales son estrictamente normalizadas: identificadores opacos de usuario/sesión, estado, país, tipo de documento, edad entera derivada del documento verificado y cuatro comprobaciones booleanas independientes. La función compara el vínculo esperado, exige consentimiento vigente, país PER, DNI peruano, edad >=18 y las cuatro señales positivas. Un `approved` aislado nunca basta. Si falta información se requiere revisión; indisponibilidad permite reintentar; menor, documento distinto o señal negativa no verifican. El resultado solo contiene estado y motivo tipificado, sin repetir los identificadores ni los datos recibidos. Claves inesperadas (por ejemplo imagen, número de DNI o payload) impiden verificar.

El contrato no convierte señales suministradas por el cliente en evidencia confiable. Antes de conectarlo se necesita un adaptador exclusivamente servidor que autentique y valide los eventos/datos del proveedor, vincule aplicación, workflow, versión, sesión y usuario con información guardada del lado servidor, compruebe el consentimiento vigente, derive la edad en la zona horaria y fecha correctas, y traduzca a estas señales solo las comprobaciones realizadas sobre la misma sesión. La documentación Didit expone pasos independientes configurables y `vendor_data`; confirmar el esquema, procedencia, códigos y cobertura real de RENIEC antes de implementarlo. Controlar repetición, orden, actualizaciones, retiro de consentimiento y cambios concurrentes antes de guardar una decisión. No guardar fotos, biometría, documentos, payloads crudos ni trazas con datos personales. Revisar retención y avisos de privacidad con el proveedor antes de cualquier integración real.

La excepción Admin futura debe mantener auditoría y exigir evidencia independiente de todas las comprobaciones obligatorias, no sustituirlas. El `verified` del flujo mock actual o su revisión Admin QA no demuestra esas señales para el proveedor real. No usar esta función como gate productivo ni habilitarla en producción.

## Costos informativos

La página de Perú de Didit anuncia US$0.20 para la consulta de DNI en RENIEC y su navegación anuncia US$0.33 para verificación de identidad completa. Si se cobraran ambas por separado, una suma aritmética sería US$0.53 por intento, sin afirmar que así se facture un workflow concreto; confirmar inclusión, facturación por resultado y reintentos con Didit antes de contratar. No se han hecho llamadas ni configurado servicios.

Fuentes: https://docs.didit.me/es/getting-started/quick-start ; https://docs.didit.me/es/sessions-api/create-session ; https://docs.didit.me/es/core-technology/database-validation/overview ; https://didit.me/es/solutions/countries/peru/ .
