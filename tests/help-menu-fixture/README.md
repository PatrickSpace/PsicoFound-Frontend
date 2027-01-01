# Ayuda: prueba visual con transporte sintético

Usar un puerto libre de loopback y ejecutar desde la raíz del proyecto:

```
./node_modules/.bin/vite --config tests/help-menu-fixture/vite.config.js --host 127.0.0.1 --port 34127 --strictPort
HELP_QA_PORT=34127 node tests/help-menu-fixture/browser.cjs
```

El fixture monta los componentes, stores y servicios de la aplicación con una identidad sintética en el store. Los módulos Firebase se reemplazan por dobles locales; Playwright bloquea cualquier solicitud fuera del servidor local. Comprueba payloads y navegación, pero no verifica Auth, Firestore o Functions reales ni entrega de mensajes. No usar datos reales.

Para la regresión del NavDrawer compartido, ejecutar el mismo servidor y `HELP_QA_PORT=34127 node tests/help-menu-fixture/drawer-browser.cjs`.
