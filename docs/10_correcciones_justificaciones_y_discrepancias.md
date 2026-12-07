# 10. Correcciones, justificaciones y discrepancias

## 1. Solicitud individual

Tipos: LATE_ARRIVAL, WRONG_STUDENT, MISSING_RECORD, TIME_CORRECTION, JUSTIFICATION, ROSTER_AMENDMENT. Contexto GATE o CLASS; estudiante, jornada, registro/versión cuando existe, valor propuesto, motivo y evidencia privada opcional. No exigir datos médicos detallados para justificar. Un estudiante puede tener solicitudes de ambos contextos; no se aplica una a los dos implícitamente.

Estados: SUBMITTED→APPROVED/REJECTED/WITHDRAWN. Solo solicitante retira mientras SUBMITTED. Revisión guarda autor, fecha, motivo y valor aprobado. El servidor verifica autoridad nuevamente al decidir. Cambio previo del registro objetivo invalida la decisión optimista con 409.

Tutor decide CLASS de su sección; ADMIN decide GATE o CLASS. El usuario que solicita no aprueba la misma solicitud (DT conservadora). Si tutor y registrador coinciden, elevar a ADMIN. El apoderado puede presentar petición/sustento para sus estudiantes; no editar directamente asistencia.

## 2. Efectos autorizados

- Llegada después de cierre CLASS: actualizar ABSENT/PENDING_REVIEW a PRESENT; puntualidad según evidencia, conservar fecha efectiva y fecha de decisión; sesión continúa CLOSED.
- Justificación: actualizar dimensión de justificación, no presencia ni puntualidad.
- Alumno equivocado: invalidación auditada del hecho incorrecto y alta/corrección del correcto dentro del mismo contexto; verificar matrícula, unicidad y alcance para ambos. Si ya existe un registro correcto no duplicarlo.
- Hora: conservar hora observada/registrada originales y nueva hora efectiva con fuente DECLARED_CORRECTION; recalcular puntualidad solo según versión histórica del horario, mostrar antes/después.
- Enmienda de padrón: recalcular afectados con preview, conservar snapshot anterior, versionar y reconciliar resultados; no importar cambios de toda la institución en una sesión sin revisión.

Cada aprobación cambia registro, versión, auditoría y outbox atómicamente. La evidencia documental privada se prepara antes y se referencia; red externa fuera de transacción. Archivo rechazado no autoriza la operación.

## 3. Reapertura global

Solo ADMIN; uso excepcional por error del cierre completo. Requiere impacto, motivo, responsable asignado y control de versión. Se preservan cierres anteriores y registros individuales aprobados; las ausencias automáticas del cierre reabierto vuelven a PENDING. Se indica calidad en revisión hasta recierre. No eliminar eventos ni ocultar modificaciones al usuario autorizado.

## 4. Discrepancias

Detección idempotente tras eventos o consulta: clave contexto/estudiante/día/tipo/versión. No generar como definitiva mientras aula OPEN, calendario suspendido o calidad REQUIRES_REVIEW. En caso de que el control de puerta siga abierto, la ausencia de entrada se muestra provisional. Asignar caso al tutor/ADMIN y permitir notas mínimas. La resolución puede referenciar una corrección pero nunca escribir ambos controles automáticamente.

No enviar avisos familiares en fase 1. La decisión de notificar discrepancias en fase 2 exige confirmación humana, no etiquetas automáticas de fuga.
