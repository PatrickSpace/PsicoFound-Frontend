# Lurems Admin — proyecto independiente

El frontend administrativo y su hosting ya se gestionan exclusivamente en [PatrickSpace/LuremsAdmin](https://github.com/PatrickSpace/LuremsAdmin), rama main, sitio https://lurems-admin.web.app. La Web App ya no contiene el código de las pantallas administrativas ni rutas que las monten. Los enlaces administrativos antiguos redirigen a una pantalla informativa que conduce al nuevo sitio. Las cuentas admin sin perfil clínico se dirigen allí; las cuentas con perfil clínico pueden seguir usando su modo paciente/psicólogo. No se altera Authentication ni las autorizaciones de Firebase.

Este repositorio conserva Cloud Functions clínicas y compartidas, Firestore y los contratos backend de los que depende Admin. Las 31 funciones exclusivas de Admin se encuentran en su repositorio independiente; consulta [el procedimiento de migración](../admin-codebase-migration.md). Las pruebas de integración backend se conservan. No se despliega el hosting Admin desde este repositorio; consulta el README del repositorio independiente.

Los escenarios browser de integración cruzada mantienen sus contratos, pero ahora necesitan un Admin local aislado en los mismos emuladores, con `LUREMS_ADMIN_QA_ORIGIN=http://127.0.0.1:<puerto>`. No deben señalar el hosting de producción; nunca se crean usuarios reales para probarlos.
