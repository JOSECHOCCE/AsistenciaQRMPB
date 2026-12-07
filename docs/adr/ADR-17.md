# ADR-17 — Consolidación de pantallas Fase 1, activación independiente Puerta/Aula y retiro de legado Stitch/Figma

**Estado:** DEC-20 confirmada por el propietario el 2026-11-24 («1 ADELANTE Y GUARDA ESA DSCION EN ENGRAM»).

## Contexto

El catálogo inicial de 35 pantallas (`ST-00` a `ST-34`) fue fragmentado originalmente para alimentar prompts individuales en Stitch MCP y Figma Make. Tras las decisiones posteriores del propietario (`DEC-16` sin exenciones individuales, `DEC-17` una sola lista diaria de aula sin horarios de aula, `DEC-18` sin tardanza ni falta en aula quedando como «No registrado», `DEC-19` padrón externo importado sin matrículas/traslados/promoción interna, y generación directa del frontend sobre la base visual aprobada), mantener 23 pantallas pendientes separadas introduce saltos innecesarios para portería, docentes y familias, además de pantallas internas de infraestructura ajenas al uso escolar.

## Decisión (DEC-20)

1. **Conservación íntegra de las superficies ya construidas y aprobadas:**
   Se mantienen vigentes sin cambios destructivos: Portada (`/`), Marco interno (`ST-00` / `/workspace`), Inicio de sesión (`ST-01` / `/login`), Invitación/Recuperación/MFA (`ST-02` / `/access`), Estructura escolar (`ST-03`), Horarios y calendario (`ST-04`), Estudiantes y fotografía (`ST-05`), Padrón de estudiantes (`ST-06`), Importar padrón (`ST-07`) y Carnets y credenciales QR (`ST-11`).

2. **Activación independiente de Puerta y Aula por colegio:**
   Puerta y Aula siguen siendo controles 100 % independientes en datos y operación. Además, la configuración institucional permitirá habilitar o desactivar de manera independiente el control de **Puerta** y/o el control de **Aula** (por ejemplo, si el colegio decide operar únicamente Puerta o únicamente Aula), ocultando limpiamente en navegación y portal familiar el módulo desactivado sin afectar datos históricos.

3. **Consolidación de las 23 superficies restantes en 6 pantallas reales para cerrar Fase 1 (listas para Fase 2 de notificaciones en tiempo real al apoderado):**
   - **Pantalla 1 · `ST-12` Puerta unificada** *(absorbe `ST-12` + `ST-13` + `ST-14`)*: selección de punto/turno, cámara lectora + tarjeta de verificación de foto/identidad y botón **Confirmar ingreso** en la misma vista operativa sin cambiar de pantalla por alumno, más pestaña *Ingresos del día / Sin carnet*.
   - **Pantalla 2 · `ST-15` Aula unificada** *(absorbe `ST-15` + `ST-16` + `ST-17` + `ST-18` + `ST-19`; se descartan `ST-20` y `ST-22`)*: selección de sección del día, registro por QR o manual en la misma lista, conteo *Registrados / No registrados* (sin tardanza ni falta según `DEC-18`), cierre manual y consulta de sesión cerrada.
   - **Pantalla 3 · `ST-08` Personal y asignaciones** *(absorbe `ST-08` + `ST-09`)*: gestión de cuentas/roles del personal (administración, control de puerta, docentes) y asignación de turnos, secciones y tutorías.
   - **Pantalla 4 · `ST-10` Apoderados y vínculos**: vinculación verificada entre apoderado y estudiante(s) con contacto validado (base obligatoria del portal familiar en Fase 1 y de las notificaciones en tiempo real en Fase 2).
   - **Pantalla 5 · `ST-23` Supervisión y reportes** *(absorbe `ST-21` + `ST-23` + `ST-24` + `ST-25`)*: resumen diario separado de Puerta y Aula por turno/sección, atención de justificaciones y exportación controlada CSV/PDF.
   - **Pantalla 6 · `ST-26` Portal familiar unificado** *(absorbe `ST-26` + `ST-27` + `ST-28` + `ST-29`)*: vista única del apoderado con selector de hijo(a), estado de **Hoy** (Puerta y Aula separados), calendario/historial mensual y datos de contacto propios.

4. **Eliminación definitiva de pantallas técnicas internas (`ST-30` a `ST-34`, más `ST-20` y `ST-22`):**
   Se retiran del alcance frontend `ST-30` (auditoría cruda), `ST-31` (consola de jobs/leases/backups), `ST-32` (editor de plantillas, cubierto por el carnet PVC CR-80 oficial de `ST-11`), `ST-33` (catálogo teórico de estados) y `ST-34` (simulador legal de purga). Sus garantías de seguridad, auditoría e integridad continúan activas en backend.

5. **Eliminación de carpetas legadas de Stitch y Figma Make:**
   Se eliminan del repositorio `prompts/` (`prompts/stitch/`, `prompts/figma-make/`, `prompts/00..02_*.md`) y `design/ST-04/figma-preview/`. Los briefs y revisiones vigentes residen únicamente en `design/ST-*/`.
