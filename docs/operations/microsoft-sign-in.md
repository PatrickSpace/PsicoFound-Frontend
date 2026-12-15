# Inicio de sesión con Microsoft

El flujo web usa el proveedor nativo `microsoft.com` de Firebase Authentication.
No solicita acceso al correo, calendario ni otros datos de Microsoft. Reutiliza
la navegación y controles existentes de Lurems después de autenticarse.

## Configurar antes de publicar

1. Crea o identifica una aplicación Web en Microsoft Entra ID. Para admitir
   tanto Outlook/Hotmail personales como cuentas de trabajo o estudio, la
   aplicación debe admitir cuentas personales de Microsoft y cuentas de cualquier
   directorio organizacional. Las políticas de cada organización pueden limitar el acceso.
2. Registra como URI de redirección Web la URL exacta que muestra el proveedor
   Microsoft en Firebase Authentication. Verifica que corresponda al
   `authDomain` del entorno (típicamente
   `https://<proyecto>.firebaseapp.com/__/auth/handler`).
3. En el proyecto Firebase de pruebas, habilita Microsoft en Authentication →
   Sign-in method y guarda el Client ID y el valor del Client Secret de Entra.
   El secreto va en la consola de Firebase, nunca en Vite, GitHub ni la app.
4. Verifica que el dominio desde el que se harán las pruebas esté autorizado en
   Firebase Authentication. Prueba en un entorno con datos sintéticos antes de
   habilitar el proveedor o fusionar este cambio en un entorno público.

## Validación

- Comprueba el acceso de una cuenta personal, una organizacional y de una cuenta
  de Lurems que ya usaba Microsoft.
- Comprueba la ruta de incorporación para usuarios nuevos. Si el correo ya
  pertenece a otro método de Lurems, el aviso debe orientar al método original,
  sin vincular cuentas automáticamente desde este formulario.
- Verifica el comportamiento al cerrar o bloquear la ventana emergente, también
  en Safari móvil; confirma que Google y correo/contraseña siguen disponibles.

[Documentación oficial de Firebase](https://firebase.google.com/docs/auth/web/microsoft-oauth)
