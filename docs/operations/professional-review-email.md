# Validación y operación de correos de Lurems

## Transporte y entorno

| Flujo | Salida y configuración |
| --- | --- |
| Verificación inicial y reenvío | Firebase Auth. Confirmar en el proyecto aislado el remitente efectivo de la plantilla, su idioma y el dominio autorizado del enlace. |
| Recuperación de contraseña y cambio de correo | Firebase Auth. Confirmar remitente, plantilla y controlador de acciones en el proyecto aislado. Registrar los avisos adicionales del cambio. |
| Aprobación y rechazo profesional | Resend por HTTPS desde Functions en `southamerica-east1`. Propuesta de remitente para validar con quien administra el DNS: `Lurems <revision@correo.lurems.lat>`. |

Para habilitar el transporte profesional en el proyecto autorizado:

1. Confirma el subdominio de envío con su responsable. Verifica en Resend el dominio y publica los registros SPF y DKIM indicados por el proveedor. Comprueba la alineación con DMARC del dominio utilizado, incluida su política heredada. Usa una clave de solo envío limitada a ese dominio.
2. Carga la clave en el secreto de Functions `RESEND_API_KEY` del proyecto autorizado. Mantén su valor fuera del repositorio y de la evidencia.
3. Define `PROFESSIONAL_EMAIL_TRANSPORT=resend`, `PROFESSIONAL_EMAIL_FROM`, `PROFESSIONAL_EMAIL_DOMAIN` y `PROFESSIONAL_EMAIL_APP_ORIGIN`. Define el origen HTTPS de la app aislada para que las acciones se comprueben en ese entorno. Verifica que el logo HTTPS de `/brand/lurems-logo-principal-transparent.png` esté accesible con ese origen. La ilustración usa `https://lurems.lat/brand/lurems-hero-1200.jpg`.
4. Verifica las URLs de Firebase Auth y los remitentes en los buzones sintéticos autorizados. Aplica el [procedimiento de release](pilot-release.md) cuando corresponda.

El modo sin transporte configurado acumula las decisiones nuevas en la cola. Si se habilita Resend con configuración incompleta, el trabajador registra ese estado y conserva la cola. La activación requiere un proyecto autorizado, una cuenta de Resend con el dominio verificado, el secreto anterior y los buzones de QA. Comprueba el remitente real de Firebase en los encabezados, ya que puede variar por proyecto.

## Cola y recuperación

La confirmación de la revisión crea un registro por solicitud y decisión en `professional_review_emails`. El trabajador `deliverProfessionalReviewEmails` se ejecuta cada minuto. Consulta un máximo de 20 registros vencidos por ejecución, incluyendo reservas interrumpidas. Usa el índice predeterminado de campo único para `nextAttemptAt`. Las reservas vencen en 2 minutos y únicamente su propietario puede actualizar el resultado. El envío usa un timeout de 10 segundos.

La petición persiste primero el destinatario verificado de Auth, el remitente, las plantillas renderizadas, la huella y la clave idempotente. Cada reintento usa esos mismos datos. Resend conserva las claves 24 horas. El trabajador aplica un margen de dos minutos y limita a seis intentos, con esperas de 1, 5, 15, 60 y 240 minutos o la espera mayor que solicite el proveedor. El estado `accepted` incluye la referencia de Resend. [Idempotencia de Resend](https://resend.com/docs/dashboard/emails/idempotency-keys)

Operaciones puede consultar `needs_review` en Firestore con acceso de servidor. Revisa `lastError`, el último estado del transporte, los tiempos y la referencia disponible. Un caso sin destinatario ni primer intento puede habilitarse nuevamente tras confirmar el correo vigente en Auth, estableciendo `status: pending` y `nextAttemptAt` a la hora actual. Si hubo un primer intento y se desconoce su resultado, reconcilia en el proveedor antes de autorizar un envío adicional. El registro conserva la referencia de la decisión y el historial del intento.

## Matriz de recepción

Registra el SHA y entorno en cada fila. Usa alias sintéticos para los buzones, hora de solicitud y recepción con zona horaria, ubicación inicial, referencia de salida si existe y evidencia del enlace. Comprueba al enviar y a los 15 minutos. Registra como tardío cualquier mensaje posterior a esa ventana. Observa Entrada, Spam y ausencia antes de mover mensajes o añadir contactos. Omite códigos de acción de Firebase, credenciales y datos identificables.

| Caso | Buzón | Envío y comprobación del enlace | SHA / entorno | Proveedor / referencia | Horas / carpeta | Resultado |
| --- | --- | --- | --- | --- | --- | --- |
| O1 | Outlook | Alta con contraseña. Confirma el correo y retoma el registro. | Pendiente | Firebase Auth | Pendiente | Pendiente |
| O2 | Outlook | Reenvío tras 60 s. Confirma una cuenta todavía pendiente. | Pendiente | Firebase Auth | Pendiente | Pendiente |
| O3 | Outlook | Recuperación. Establece otra contraseña e inicia sesión. | Pendiente | Firebase Auth | Pendiente | Pendiente |
| O4 | Outlook | Cambio hacia este buzón. Confirma, renueva sesión y comprueba Auth y perfil. | Pendiente | Firebase Auth | Pendiente | Pendiente |
| O5 | Outlook | Aprobación. Continúa con el titular y abre su espacio profesional. | Pendiente | Resend | Pendiente | Pendiente |
| O6 | Outlook | Rechazo. Continúa con el titular, lee el motivo, corrige y vuelve a enviar. | Pendiente | Resend | Pendiente | Pendiente |
| G1 | Gmail | Alta con contraseña. Confirma el correo y retoma el registro. | Pendiente | Firebase Auth | Pendiente | Pendiente |
| G2 | Gmail | Reenvío tras 60 s. Confirma una cuenta todavía pendiente. | Pendiente | Firebase Auth | Pendiente | Pendiente |
| G3 | Gmail | Recuperación. Establece otra contraseña e inicia sesión. | Pendiente | Firebase Auth | Pendiente | Pendiente |
| G4 | Gmail | Cambio hacia este buzón. Confirma, renueva sesión y comprueba Auth y perfil. | Pendiente | Firebase Auth | Pendiente | Pendiente |
| G5 | Gmail | Aprobación. Continúa con el titular y abre su espacio profesional. | Pendiente | Resend | Pendiente | Pendiente |
| G6 | Gmail | Rechazo. Continúa con el titular, lee el motivo, corrige y vuelve a enviar. | Pendiente | Resend | Pendiente | Pendiente |

Si un mensaje cae en Spam o queda ausente, reúne encabezados anonimizados, resultados de autenticación y respuesta de salida. Comprueba SPF, DKIM, DMARC y alineación del remitente real. Identifica la causa, registra quién puede resolverla y repite el caso tras la corrección. Para CA17, registra también el onboarding de una cuenta Gmail con Google real y de una cuenta con contraseña y verificación por enlace. [Directrices de Gmail](https://support.google.com/a/answer/81126) · [Postmaster de Outlook](https://substrate.office.com/ip-domain-management-snds/postmaster)
