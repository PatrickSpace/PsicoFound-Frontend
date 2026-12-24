# Privacidad 17 · alcance de QA

Use los emuladores de Auth, Firestore y Functions en loopback, un proyecto `demo-*` y el control `runtime_controls/privacy_17` en esa base. Las pantallas nuevas también requieren las flags locales de Vite. El flujo de QA conserva cuentas y datos, y la revisión de la devolución es simulada.

## Revisión del saldo retenido

Cuando una baja o solicitud debe devolver saldo y el origen no está acreditado, Web App genera un caso de QA identificado por código y lo mantiene en revisión. El importe puede quedar indeterminado. Un revisor autorizado abre **Admin → Soporte y privacidad → Revisión de privacidad QA**, revisa el origen y registra un motivo de la lista. Admin registra el actor, el momento y la versión. Un reintento con la misma versión y motivo devuelve el resultado previo.

Desde Cuenta y privacidad, el paciente ve la revisión de su propio saldo. El operador no introduce ni confirma un importe o destino de pago en esta cola. La revisión conserva el saldo retenido y deja al caso con el origen sin verificar. La cola de saldo y su auditoría tienen acceso directo denegado en las reglas de Firestore. Las vistas usan funciones con controles de identidad y ámbito.

## Continuidad documental

En la continuidad de una terapia, el paciente puede autorizar individualmente su diario, títulos de metas y resúmenes de sesión ya compartidos. El lector verifica el vínculo y el consentimiento vigente en servidor y devuelve campos seleccionados.

La categoría documental se mantiene deshabilitada. Los archivos del repositorio no implementan almacenamiento de documentos del paciente, un registro que pruebe su origen y titularidad ni una autorización documental vigente que pueda validar el lector. Las colecciones clínicas o las notas internas no sirven como sustituto. La interfaz explica el límite y la función rechaza peticiones que intenten incluir documentos o notas privadas. Habilitar dicha categoría exige identificar un modelo de archivos autorizado con selectores por documento, controles de lectura y revocación en servidor y una política aprobada de titularidad y acceso.
