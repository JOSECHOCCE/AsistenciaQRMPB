# T-UX-26-D · Portal familiar

Diseño local de ST-26 revisión 04 en `feature/fundacion-v3`. Entrega de una revisión para aprobación visual. Verificación estática, según la política de prototipos.

## Specs

- **S1.** «este frontend si debe ser lo mas profesional, que aombe al padre de famila bien ordenado, colorido, nose escucho tus usgerencias»
- **S2.** «tambein debe reflejarse el historial, si hace click en el calendario en una fecha de mostarle mas detatalles, esas son mis ideas tu que mas agregraias o mejorarias  nose»
- **S3.** «debe ser inovador colorido, ue asombre al apoderado interactivo, etc»
- **S4.** «no solo eso si no visualmente y los efectos sean deslubrantes»
- **S5.** «pero agregar baner lateral pues y el claendarro ese color esa fiorma nse no me gusya»
- **S6.** «no pues un banner como el de administrador»
- **S7.** «MM NOSE NO ME GUSTA, EL HISTORIAL DEBERIA VERSE COMO CALENDARIO TAMBIEN, MEORAR MIS DATOS, DAME OTRO PHOMT EN DONDE SE VEA EL ONTEXTO O EL OBJETIVO DE ESTAS PANTALLAS»
- **S8.** «aja con esos aplicalo, y muestrame el prototipo». Aplicar los ajustes de contraste, privacidad del perfil y la ficha, configuración de demo y cambio de sección en el diseño aportado.
- **S9.** «entonces adelnte». Integrar Revisión 04 en `/workspace` para `GUARDIAN` con cierre de sesión en barra lateral, resumen numérico dinámico y meses reales del año escolar, datos de contacto reales en solo lectura sin verificación SMS/WhatsApp y frontera HTTP segura (`/api/v1/portal/*`).

## Tasks

- [x] `T-UX-26-D` · S1–S8 · Direct inline · DONE (`e82ac2f`, aprobación explícita 2026-11-26). ST-26 unifica Hoy, calendario, historial y datos propios según DEC-20/DEC-23.
- [x] `T-UX-26-I` · S1–S9 · Direct inline · DONE (evidencia en `control/evidencias/T-UX-26-I.md`, `verify` Pass 2 `PASS`). Integración real de ST-26 Portal familiar (backend HTTP + UI real en `/workspace` para `GUARDIAN`, respetando controles Puerta/Aula del colegio, cierre de sesión, meses/resumen dinámicos y datos reales de contacto).

## Log

- **L1 · 2026-11-25.** «hazlo aver como queda»
- **L2 · 2026-11-25.** Revisión local en [public/design/st-26](../../public/design/st-26/index.html). Evidencia de sintaxis, estructura, detector y HTTP local en [T-UX-26-D](../../control/evidencias/T-UX-26-D.md). La revisión visual y el commit de diseño quedan pendientes de aprobación.
- **L3 · 2026-11-25.** «pero agregar baner lateral pues y el claendarro ese color esa fiorma nse no me gusya». Dirección en [ST-26 revisión 02](../../design/ST-26/revision-02.md).
- **L4 · 2026-11-25.** Revisión 02 disponible en la maqueta local. Sintaxis, estructura, detector y recursos HTTP verificados. Pendiente aprobación visual.
- **L5 · 2026-11-25.** «no pues un banner como el de administrador». Dirección en [ST-26 revisión 03](../../design/ST-26/revision-03.md).
- **L6 · 2026-11-25.** Revisión 03 disponible en la ruta local de ST-26. Sintaxis, estructura, detector y recursos HTTP verificados. Pendiente aprobación visual.
- **L7 · 2026-11-25.** «aja con esos aplicalo, y muestrame el prototipo». El propietario autoriza adaptar el HTML entregado para la [revisión 04](../../design/ST-26/revision-04.md).
- **L8 · 2026-11-26.** Se adaptó el HTML de referencia con datos sintéticos. Verificadas sintaxis, estructura, detector y entrega HTTP. La maqueta se abrió en el navegador integrado. Pendiente aprobación visual.
- **L9 · 2026-11-26.** «entonces adelnte». El propietario aprueba la Revisión 04 para cerrar `T-UX-26-D` (`e82ac2f`) e iniciar `T-UX-26-I` con los 3 ajustes prácticos de integración (S9: botón de cerrar sesión en barra lateral, meses/resumen dinámico real del año escolar y datos de contacto fieles al backend sin verificación SMS/WhatsApp).
- **L10 · 2026-11-26.** `T-UX-26-I` cerrada en `DONE`. Backend (`getFamilyProfile`, `getFamilyOverview`, `/api/v1/portal/*`), UI integrada en `/workspace`, 8/8 pruebas nuevas + 28/28 regresiones `T-POR-02..04` + `typecheck` (0 errores) + `node --check` + `verify` Pass 2 **`PASS`** tras remediar `configuredSecret()`, alcance de `calendar_overrides`/`MAKEUP_DAY` y pistas de ficha diaria. Evidencia en [T-UX-26-I](../../control/evidencias/T-UX-26-I.md).
