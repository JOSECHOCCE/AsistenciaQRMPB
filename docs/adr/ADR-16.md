# ADR-16 — Padrón externo para asistencia por QR

**Estado:** DEC-19, instrucción del propietario del 2026-11-23. Diseño e implementación se aprueban por separado.

El colegio administra su matrícula oficial. El sistema de asistencia usa el padrón entregado por el colegio para determinar qué estudiantes se esperan en cada turno y sección. Los procedimientos académicos de matrícula, traslado, retiro y promoción pertenecen al colegio. Para un nuevo año de asistencia se carga el padrón de ese año.

- La carga relaciona el código estable del estudiante con una sección del año seleccionado. La sección determina el turno. La vista previa muestra altas, coincidencias, diferencias y errores antes de confirmar.
- El administrador puede desactivar a un alumno en su ficha. La desactivación local revoca su QR y lo excluye de nuevos padrones. Conserva registros y padrones de jornadas ya abiertas o cerradas. Solicita motivo y deja auditoría. La ausencia de una fila en un archivo conserva el estado del alumno.
- Una diferencia de sección declarada en un archivo requiere revisión. Los ajustes autorizados mediante una carga deben tener vigencia explícita. Las incidencias de jornadas ya fijadas siguen el procedimiento de corrección auditada.
- El cierre del año de asistencia conserva la consulta histórica. La relación interna de año, alumno, sección y vigencia sirve de base a los padrones independientes de puerta y aula.

ST-06 consulta el padrón y enlaza a la importación de ST-07. ST-05 conserva la ficha y la desactivación administrativa. Los encabezados de origen, el código estable y la distribución de archivos se verifican con una muestra sintética del formato del colegio.
