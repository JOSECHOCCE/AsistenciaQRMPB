# ADR-15 — Una lista diaria de aula sin horario configurado

**Estado:** DEC-17 y la decisión posterior de no registrar tardanza en aula confirmadas por el propietario. La pantalla y los servicios locales se adaptaron parcialmente; la integración y la adaptación de la puntualidad siguen pendientes.

## Decisión

Hay una sola lista de asistencia de aula por sección académica y fecha lectiva. No se crea otra lista por cada profesor, curso o salón físico. Un docente autorizado inicia la sesión de su sección, registra la asistencia y revisa y confirma el cierre cuando corresponda durante la jornada.

El administrador no debe configurar horas de apertura, tardanza o cierre de aula para pasar lista. Las horas de ingreso por puerta se configuran por turno y son independientes del aula. La ausencia de ingreso no crea una ausencia de aula.

Una sesión no iniciada o incompleta permanece pendiente; ningún proceso la cierra para generar faltas automáticamente. Pasada la jornada se mantiene la revisión histórica por tutor o administrador con evidencia. El cierre sigue sujeto a resumen, verificación y confirmación del responsable; los cambios posteriores usan los mecanismos autorizados.

## Alcance y transición

- Se mantienen el responsable único, los permisos por sección y el control de concurrencia. Varios docentes no crean listas separadas para la misma sección y fecha.
- El propietario resolvió DP-02 indicando que no existe tardanza en aula. Las modalidades históricas no deben usarse para nuevas clasificaciones; su adaptación técnica está pendiente y no reclasifica datos existentes.
- Los servicios locales rechazan crear o reemplazar horarios de aula y dejan las nuevas listas sin vincularlos. El esquema todavía conserva horas y referencias históricas, y las sesiones existentes no se modifican. La adaptación de otros contratos y de la integración debe completarse conservando el historial y sin borrar datos automáticamente.
- Requisitos y tareas impactados incluyen RF-SCH-03/T-SCH-03, RF-CLA-02/T-CLA-02, RF-CLA-05/T-CLA-05 y T-UX-04-D/I. Los registros anteriores son evidencia histórica, no prueba de adaptación a DEC-17.
- El motivo de cambios de horario de puerta y su contrato de auditoría son un asunto separado; esta decisión no los modifica.

## Evidencia

Tras explicar que el administrador solo configuraría las horas de ingreso y que el docente pasaría lista y cerraría la sesión de aula, el propietario respondió: «si y la sitencia en el aula es solo una vez r dia no varias veces , entiendes?».

## Actualización: resultado sin registro (DEC-18)

El 2026-11-05, ante la pregunta de si «No registrado» debía quedar como estado distinto y no contar como falta al cerrar, el propietario respondió: «DEBE QUEDAR COMO NO REGISTRADO». Por lo tanto, el cierre manual debe conservar ese resultado como «No registrado», sin convertirlo automáticamente en falta. La decisión aplica al aula; puerta conserva sus reglas independientes.

El código actual todavía convierte los pendientes de aula en ausencias al cerrar. La representación técnica de «No registrado» y la adaptación de contratos, pantalla, reportes y pruebas quedan pendientes. Las ausencias históricas no se eliminan ni reclasifican sin una decisión sobre su tratamiento.

El propietario confirmó después: «ADAPTALO A CODIGO, EN EL AULA NO EXISTE ARDANZA NI FALTA». Por ello, para el aula ya no corresponde registrar ni calcular tardanza o falta. La adaptación técnica se hará por tareas; los datos históricos se conservan y la puntualidad de ingreso por puerta permanece independiente.
