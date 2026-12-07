# ADR-14 — Registro obligatorio sin exenciones individuales

**Estado:** DEC-16 confirmada por el propietario el 2026-11-05. La adaptación del sistema y de sus contratos sigue pendiente; esta decisión no demuestra que ya esté implementada.

## Decisión

Todos los estudiantes con matrícula vigente y esperados en una jornada lectiva deben registrar asistencia en cada contexto que corresponda. No se configuran exenciones individuales para nuevas jornadas. Al cerrar el control de puerta del turno, el sistema identifica automáticamente como «falta de ingreso» (`NO_ENTRY`) a los esperados sin ingreso confirmado, siempre sujeto a la calidad de la jornada y a la resolución de registros pendientes. La ausencia de un registro no demuestra que una persona haya pasado por la puerta.

Puerta y aula mantienen sus registros independientes. Una falta de ingreso no crea una falta de aula. En aula, el responsable revisa y confirma el cierre; una sesión no iniciada o incompleta permanece pendiente y ningún proceso automático la transforma en faltas.

Se mantienen los días no lectivos, feriados, vacaciones y suspensiones del calendario según corresponda, así como la validación de configuraciones incompatibles y la reconciliación cuando afecten controles existentes. La pantalla ST-04 debe priorizar calendario y horarios con lenguaje comprensible; no presenta la gestión de exenciones individuales y muestra conflictos solo cuando exigen una acción o revisión.

Se mantienen las justificaciones, correcciones auditadas, contingencias, registros posteriores autorizados y revisión de incidencias. Justificar no transforma una falta en presencia ni una tardanza en puntualidad.

## Impacto y transición

- Esta decisión prevalece sobre referencias anteriores incompatibles a exenciones individuales en requisitos, pantallas y briefs. No cambia por sí sola el comportamiento del software existente.
- El código y los contratos vigentes todavía contienen operaciones, estados, campos y cálculos de exenciones. Afectan puerta, aula, correcciones, calendario familiar, supervisión y reportes. Su adaptación debe trazarse con los IDs existentes y verificarse durante la implementación.
- Áreas y tareas existentes que requieren evaluar su adaptación: T-GAT-01 y T-GAT-06 (padrón y cierre de puerta), T-CLA-02 y T-CLA-08/09/12 (padrón y cierre de aula), T-COR-03 (justificaciones y operaciones legadas), T-POR-02/03 (resumen y calendario familiar), T-REP-01 (indicadores) y T-UX-04-D/I (diseño e integración). La evidencia de tareas anteriores se conserva como historia; no demuestra cumplimiento de DEC-16.
- `contracts/openapi.yaml`, `contracts/operaciones.json`, migraciones y evidencia histórica describen la versión técnica actual; no se modifican ni se presentan como ya migrados por esta decisión documental. Antes de cambiar contratos o datos se debe definir compatibilidad y una transición auditada.
- Los datos y resultados históricos existentes no se eliminan ni reclasifican automáticamente. Su tratamiento, si existen, queda pendiente de una decisión específica con análisis de impacto.
- T-UX-04-D permanece en revisión: la maqueta actual no se considera aprobada ni integrada por esta decisión. Las pruebas del prototipo quedan postergadas a la implementación por instrucción del propietario.

## Evidencia de la decisión

El propietario indicó: «NO EISTEN, ASUME QUE TODOS DEBEN PASAR REGISTRO SI EL ESTUDIANTE PASA SIN REGISTRARSE, AUTOMATICAMENTE EL SISTEMA DEBE PONERLO COMO FALTA» y luego aprobó la recomendación de identificar la falta de ingreso al cierre, mantener puerta y aula independientes y conservar días no lectivos y revisión por incidencias: «ESTA BIEN TU sugerncia, acualiza la documentacion so de excepciones conficto, etc».
