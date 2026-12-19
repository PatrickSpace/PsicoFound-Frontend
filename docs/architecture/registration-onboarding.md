# Registro y onboarding por tipo de cuenta

## Objetivo

Separar la autenticación de Firebase Auth, la información adicional del usuario
y la habilitación de permisos profesionales. Elegir "Psicólogo/a" durante el
registro expresa una intención, pero nunca concede el rol `psychologist`.

## Flujo

1. El usuario selecciona `patient` o `psychologist` en `/registro`.
2. Se autentica con Google o con correo y contraseña.
3. `finalizeRegistration` crea o actualiza `users/{uid}` y conserva roles
   existentes.
4. El router envía al usuario a `/onboarding/paciente` o
   `/onboarding/psicologo`.
5. El paciente completa sus datos básicos y continúa a la encuesta.
6. El psicólogo envía una solicitud y ve el estado pendiente.
7. Un administrador aprueba o rechaza la solicitud desde la vista admin.
8. Al aprobar, una transacción crea el perfil en `therapists`, añade el rol
   `psychologist` y actualiza la solicitud.

## Respuesta visual al navegar

Desde el 03/11/2026, `installNavigationFeedback` se registra antes del guard de
cuenta. Muestra una barra de progreso y «Cargando…» mientras se recupera Auth,
se consulta el perfil/acceso y se descarga la vista. A los ocho segundos cambia
el texto para indicar que el acceso sigue preparándose; no impone una espera
artificial ni omite las comprobaciones de la cuenta.

El indicador permanece durante las redirecciones de un registro incompleto y
termina al confirmar la pantalla de destino. Una cancelación o error libera los
botones; un error de navegación muestra el aviso global para volver a intentarlo.
Una petición anterior no puede ocultar la carga de otra navegación más reciente.

Los cuatro accesos de la portada se deshabilitan mientras hay una navegación
pendiente. «Ya cuento con un terapeuta» abre `/sesiones`; una visita sin sesión
pasa por login conservando ese destino y una cuenta incompleta continúa por el
onboarding correspondiente. Los enlaces legales permanecen disponibles.

## Estados

El documento `users/{uid}` utiliza:

- `registrationIntent`: `patient` o `psychologist`.
- `onboardingStatus`: `pending` o `complete`.
- `patientOnboardingStatus`: `pending` o `complete`.
- `professionalAccessStatus`: `draft`, `pending`, `approved` o `rejected`.
- `roles`: lista de permisos efectivos.

Todas las cuentas nuevas conservan `patient` como acceso base. Una cuenta
profesional aprobada utiliza `["patient", "psychologist"]`, lo que permite
alternar vistas sin mezclar la autorización de cada recorrido.

## Operaciones sensibles

Las siguientes Cloud Functions callable son el único punto de escritura para
el onboarding y las solicitudes profesionales:

- `finalizeRegistration`
- `completePatientOnboarding`
- `submitPsychologistApplication`
- `reviewPsychologistApplication`

La aprobación profesional se ejecuta dentro de una transacción de Firestore.
El cliente nunca puede asignarse el rol `psychologist` ni crear directamente un
perfil público de terapeuta.

## Compatibilidad

Los usuarios existentes sin `registrationIntent` conservan el tratamiento de
onboarding legado. Eso no exime de elegibilidad, correo verificado ni consentimiento
vigente: las comprobaciones de acceso posteriores se describen en
[cuenta y privacidad](../operations/pilot-privacy.md). Si una cuenta
existente entra por el registro y elige el recorrido profesional, puede iniciar
la solicitud sin perder sus roles actuales.

## Candidato #25: alta de pacientes voluntaria e independiente

En QA, habilitar exclusivamente mediante el documento protegido por servidor
`runtime_controls/independent_profiles` con `enabled: true`. Ausente o
deshabilitado conserva el contrato histórico. No habilitar en producción hasta
validar las reglas y ambos recorridos. El marcador `independentProfiles: true`
se asigna solamente a nuevas identidades y conserva su significado aunque se
deshabilite la creación de nuevas cuentas independientes. No hay migración.

El nuevo registro crea una identidad, no un rol. La solicitud profesional no
añade paciente; la aprobación administrativa añade únicamente psicólogo. En
Configuración > Vista y accesos (o en la espera de aprobación) se ofrece Activar
perfil de paciente. Se reutiliza el formulario normal de paciente, con los datos
personales precargados para confirmar/corregir y una confirmación explícita.
Completar el alta requiere correo verificado, consentimiento vigente, fecha
válida y elegibilidad; el servidor agrega paciente sin modificar el estado de la
solicitud profesional. La encuesta de paciente es el siguiente paso habitual.
Cancelar el formulario no crea ni modifica el perfil. El modo paciente se
habilita solamente tras completar el alta; la cuenta mantiene el mismo UID.

Las reglas Firestore en QA impiden crear documentos de identidad directamente y
restringen las lecturas clínicas propias a pacientes con alta completa cuando la
identidad tiene el nuevo marcador. El acceso profesional a terapias asignadas
sigue separado. La administración no puede añadir el rol paciente a una
identidad marcada por edición de roles. Se conserva el acceso de las cuentas
preexistentes, incluidas las de doble rol; evaluar cualquier transición por
separado antes de producción.
