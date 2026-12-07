# 01. Visión, alcance y decisiones

Versión 3.0 · 13 de octubre de 2026 · Especificación para construcción. No acredita implementación, aprobación visual ni puesta en producción.

## 1. Propósito

Entregar a un colegio de aproximadamente 800 estudiantes de primaria y secundaria un sistema independiente de control de ingreso y asistencia diaria en aula. Facilitar registros verificables, supervisión del personal y consulta familiar, con integridad de datos y continuidad operativa. Ebbiner fue exclusivamente una referencia comercial: no es proveedor, dependencia, fuente de datos ni destino de integración.

El proyecto pertenece al curso de servicio social. Su evaluación debe incluir utilidad institucional, capacitación y transferencia, además de calidad técnica. No se presume un contrato, presupuesto o aceptación institucional que no se haya obtenido.

## 2. Acuerdos confirmados de esta conversación

| ID | Acuerdo | Consecuencia |
|---|---|---|
| DEC-01 | Sistema independiente, especializado en asistencia. | Sin integración con Ebbiner ni copia de su identidad. |
| DEC-02 | Aproximadamente 800 estudiantes; primaria por la mañana y secundaria por la tarde. | Configuración diferenciada por nivel/turno; no reutilizar 07:45/09:00 como horarios confirmados. |
| DEC-03 | Puerta y aula son controles separados. | Ninguno crea, exige o completa el registro del otro. |
| DEC-04 | En aula se toma asistencia una vez al día. | Una sesión por sección/jornada; sin asistencia por curso. |
| DEC-05 | Se prefiere al primer docente; cualquier personal con permiso y ámbito puede registrar. | Delegación y reemplazos verificables; no acceso público al escáner. |
| DEC-06 | Cuatro roles: administrador, docente, personal de control y apoderado. | Tutor de sección es una asignación del docente, no un quinto rol. |
| DEC-07 | Sesión de aula: iniciar, registrar, revisar y finalizar. | Al cerrar se bloquea el escaneo ordinario. |
| DEC-08 | La sección finalizada deja de estar pendiente, pero permanece consultable. | No se borra ni se oculta su evidencia. |
| DEC-09 | Una sesión en curso conserva avance; una sesión sin completar no genera faltas por abandono. | Guardado por registro, recuperación de conexión y supervisión de pendientes. |
| DEC-10 | Llegadas posteriores y correcciones se tramitan con control del tutor/administrador. | No reapertura ordinaria por cualquier docente. |
| DEC-11 | Tutor y administrador consultan responsables, tiempos e historial; tutor solo su ámbito. | Supervisión trazable y permisos por sección. |
| DEC-12 | Portal familiar: hoy, resumen, calendario e historial; solo estudiantes vinculados. | Contadores separados de puerta y aula. |
| DEC-13 | Notificaciones automáticas de asistencia en tiempo real son fase 2. | Fase 1 guarda eventos y permite consulta; no envía avisos de asistencia por push, WhatsApp, SMS o correo. |
| DEC-14 | Inicialmente se acordó generar directamente el frontend con Codex desde la landing aprobada, con revisión visual humana. | El propietario indicó posteriormente usar Figma Make para nuevas pantallas, una por una. Se conservan briefs, revisiones y aprobación visual explícita. |
| DEC-15 | El paquete v2 es referencia, no límite ni norma concurrente. | Esta v3 sustituye sus reglas incompatibles para el nuevo desarrollo. |
| DEC-16 | El propietario confirma que todos los estudiantes deben registrar asistencia y que no existen exenciones individuales. | En jornadas lectivas, el padrón esperado se determina por matrícula, calendario y contexto, sin excluir estudiantes por exenciones individuales. La falta de ingreso se determina automáticamente al cerrar el control de puerta, sujeto a revisión por incidencias; no crea ausencia en aula. La interfaz ST-04 prioriza calendario y horarios. Decisión del 2026-11-05; ver [ADR-14](adr/ADR-14.md). |
| DEC-17 | En aula hay una sola lista por sección y día; el docente autorizado la registra y cierra durante la jornada sin un horario de aula configurado por el administrador. | Puerta conserva su horario por turno. Una lista incompleta permanece pendiente. La adaptación de pantalla y sistema sigue pendiente. Ver [ADR-15](adr/ADR-15.md). |
| DEC-18 | En aula no existe tardanza ni falta; al cerrar, el estudiante sin registro queda como «No registrado» y no se cuenta como falta. | El cierre sigue siendo manual. La adaptación del código, contratos, reportes y tratamiento de datos históricos está pendiente; no cambia el control de puerta. Ver [ADR-15](adr/ADR-15.md). |
| DEC-19 | El colegio gestiona la matrícula oficial. El sistema independiente registra asistencia por QR usando el padrón que entrega el colegio. | Importar y consultar el padrón por año y sección. El administrador puede desactivar al alumno en el sistema de asistencia y conservar su historia. Ver [ADR-16](adr/ADR-16.md). |
| DEC-20 | Se consolidan las 23 pantallas pendientes del catálogo original Stitch en 6 pantallas operativas reales (`ST-12` Puerta, `ST-15` Aula, `ST-08` Personal y asignaciones, `ST-10` Apoderados, `ST-23` Supervisión y reportes, `ST-26` Portal familiar), se permite habilitar/desactivar independientemente Puerta o Aula por colegio, se descartan `ST-20`, `ST-22` y `ST-30..34`, y se eliminan `prompts/` y `design/ST-04/figma-preview/`. | Cierre ágil de Fase 1 sobre las 10 pantallas ya construidas + 6 consolidadas, dejando listos apoderados y eventos para notificaciones en tiempo real de Fase 2. Ver [ADR-17](adr/ADR-17.md). |

## 3. Alcance completo de fase 1

Identidad; roles/ámbitos; estructura escolar y calendario; padrón vigente e histórico para asistencia; estudiantes/fotos; apoderados verificados; carnets QR; ingreso general; sesiones de aula; reemplazos; cierre; justificaciones; solicitudes y correcciones; comparación interna; paneles por rol; portal familiar; importaciones; reportes; auditoría; configuración; copias/restauración; monitoreo; documentación de uso; pruebas y piloto. Las exenciones individuales quedan fuera del comportamiento objetivo por DEC-16; los registros y contratos existentes se conservan hasta resolver su adaptación.

Se prepara el contrato de eventos y la separación de canales para fase 2. El correo estrictamente necesario para invitaciones/recuperación de cuenta puede existir en fase 1; no se utiliza como notificación de asistencia. Esta distinción debe mantenerse en interfaz, contratos, pruebas y costos.

## 4. Fuera de fase 1

Notificaciones de asistencia, notas, pagos, gestión académica de matrícula, traslados, retiros y promoción, control por curso, salidas, geolocalización continua, reconocimiento facial, torniquetes, app nativa, IA predictiva y SaaS para múltiples colegios. Se conserva `school_id` para consistencia, sin construir administración multiinstitucional. No existe obligación de migrar a AWS/GCP/Azure en fase 2: esa fase significa comunicación, no migración automática de nube.

## 5. Autoridad y cambio

Instrucciones posteriores del propietario > DEC confirmadas > reglas normativas de esta v3 > contratos/datos > tareas > ejemplos. Los cambios se registran por ADR y análisis de impacto; no resolver contradicciones silenciosamente por orden de lectura. Una decisión del colegio necesaria para datos reales se registra con responsable y evidencia.

Los detalles de implementación adoptados en `docs/adr/` son decisiones técnicas propuestas por el redactor (DT), no citas atribuidas al usuario. Pueden ejecutarse como base técnica reversible una vez revisados en la tarea inicial. Las decisiones de producto pendientes (DP) no se inventan ni bloquean partes independientes.

## 6. Éxito y límites

Medir durante piloto: tiempo de registro, sesiones terminadas, registros corregidos, discrepancias revisadas, porcentaje de familias vinculadas y recuperación comprobada. Meta: cubrir el 100 % de los requisitos de fase 1 mediante evidencia verificable; no prometer cero defectos ni disponibilidad contractual sin servicio contratado.

No importar el supuesto estado «1/176 completado» de v2. Este paquete inicia con todas las tareas pendientes. Si existe código, el agente debe inventariarlo y demostrar equivalencia antes de reutilizarlo.
