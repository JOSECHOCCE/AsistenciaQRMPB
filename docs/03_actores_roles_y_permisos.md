# 03. Actores, roles, permisos y ámbitos

## 1. Roles canónicos

`ADMIN`, `TEACHER`, `CONTROL_STAFF`, `GUARDIAN`. No existe rol público para escanear, ni cuenta necesaria del alumno. Una cuenta individual puede tener más de un rol si el administrador lo autoriza; la interfaz muestra el contexto activo y la API vuelve a comprobar permisos. Nunca compartir una cuenta entre docentes.

Un rol describe capacidades posibles. Una asignación determina dónde y cuándo se ejercen. El tutor es un TEACHER con `tutor_assignment` vigente, no un quinto rol ni sinónimo de GUARDIAN.

## 2. Matriz normativa

| Acción | ADMIN | TEACHER | CONTROL_STAFF | GUARDIAN |
|---|---|---|---|---|
| Configurar colegio/calendario/catálogos | Colegio | No | No | No |
| Gestionar usuarios y asignaciones | Colegio | No | No | No |
| Importar padrón y verificar vínculos | Colegio | No | No | No |
| Leer QR y confirmar en puerta | Con contexto de puerta | Solo grant de puerta | Solo grant de puerta | No |
| Iniciar/registrar/cerrar aula | Con toma de control explícita | Secciones con grant de registro | Secciones con grant de registro | No |
| Consultar padrones completos | Colegio | Secciones autorizadas | Mínimo necesario para ámbito | No |
| Solicitar corrección/llegada posterior | Colegio | Sección autorizada | Ámbito autorizado | No |
| Resolver corrección del aula | Colegio | Solo tutor vigente de la sección | No | No |
| Corregir puerta | Colegio | No, incluso tutor | No | No |
| Reabrir sesión cerrada | Solo ADMIN con motivo | No | No | No |
| Transferir sesión en curso | Colegio | Responsable a reemplazo autorizado | Responsable a reemplazo autorizado | No |
| Ver ambos controles de un grupo | Colegio | Tutor vigente; otros solo vista operativa autorizada | Vista de puerta autorizada | Solo estudiantes vinculados |
| Justificar ausencia/tardanza de aula | Colegio | Tutor de sección | No | No |
| Presentar sustento de justificación | Colegio | Según su tarea | Según su tarea | Solicitud para estudiante propio |
| Exportar reportes | Colegio | Tutor, solo sección asignada | No global | Constancia individual propia |
| Consultar auditoría general | Sí | Solo historial de su sección necesario | Solo sus operaciones necesarias | No; ve corrección relevante saneada |

La lectura del tutor de los ingresos de su grupo no otorga permiso de modificarlos. Resolver discrepancias tampoco autoriza a fabricar el registro faltante.

## 3. Grants y asignaciones

Permisos operativos: `gate.scan`, `class.scan`, `class.start`, `class.close`, `class.transfer`, `class.request_correction`, `class.review_correction`, `section.supervise`, `report.export`. Ámbitos: puerta/turno o sección, con `valid_from`, `valid_to`, otorgante y motivo. Una fecha final vencida o una cuenta suspendida revoca efectos inmediatamente en escrituras críticas.

El primer docente del día se modela con una asignación simple sección+día de semana o reemplazo para fecha concreta; no requiere motor de horarios por cursos. Se conserva el responsable previsto y el real. Solo el dueño actual de la sesión registra/cierra; ADMIN puede tomar control mediante acción explícita. Ser tutor no permite modificar en paralelo la sesión que otro posee: debe transferir o usar la corrección posterior.

## 4. Historial y familias

Un tutor recién designado puede consultar el historial del año escolar de su sección para seguimiento, con auditoría. Al terminar su asignación pierde acceso, salvo permiso histórico específico otorgado por ADMIN. Un apoderado con vínculo vigente puede consultar el historial autorizado del alumno, incluyendo períodos anteriores según el alcance verificado de ese vínculo; su revocación bloquea nuevas consultas/descargas.

Nombres, código o DNI no prueban parentesco. La verificación del vínculo usa el padrón/documentación institucional y un responsable identificado. Nunca vincular por apellido o teléfono coincidente.

## 5. Controles técnicos exigidos

Autorización en cada caso de uso: actor activo, rol, permiso, colegio, objeto, vigencia y estado. Repetir en confirmar/cerrar/decidir; no basta con validar al mostrar la pantalla. Aplicar también en archivos, jobs, exportaciones y búsquedas. Responder 404 para objetos ajenos cuya existencia deba ocultarse; 403 para acción denegada en objeto visible. Pruebas de IDOR y revocación entre preview y confirmación son obligatorias.

MFA para ADMIN; para tutor al ejecutar correcciones sensibles, política técnica inicial de autenticación reforzada a validar en piloto. El flujo de recuperación privilegiada es institucional y auditado. Los permisos no se extraen de campos editables enviados por el navegador.
