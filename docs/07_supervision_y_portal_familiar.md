# 07. Supervisión, portal familiar y reportes

## 1. Panel administrativo

Filtrar fecha, nivel, turno y sección. Mostrar secciones PLANNED/OPEN/CLOSED, calidad en revisión, responsable previsto/real, inicio/cierre, pendientes y solicitudes. Separar la salud técnica de «nadie inició sesión». Comparar puerta/aula sin crear ni corregir datos por inferencia. No hay clasificación disciplinaria automática.

ADMIN accede al colegio; tutor a secciones asignadas; docente registrador a operación necesaria. Una asignación de tutor habilita lectura del ingreso de estudiantes de su sección, pero no edición de puerta.

## 2. Discrepancias internas

| Puerta | Aula | Lectura permitida |
|---|---|---|
| ENTRY | PENDING o sesión abierta sin registro | Pendiente, no incidente definitivo. |
| ENTRY | PRESENT | Ambos controles registrados. |
| ENTRY | ABSENT en CLOSED | Revisar diferencia; no afirmar fuga. |
| NO_ENTRY | PRESENT | Registro de puerta faltante. |
| NO_ENTRY | ABSENT en CLOSED | Ausencia en aula y falta de registro general. |
| Cualquier estado | REQUIRES_REVIEW | Esperar reconciliación. |

Incidencia tiene tipo, referencias, responsable, estado OPEN/INVESTIGATING/RESOLVED/DISMISSED y motivo. Resolverla no altera asistencia; una corrección es operación separada vinculada. Recalcular detección cuando cambie un control evita mostrar diferencias obsoletas. El historial de incidencia permanece.

## 3. Cuatro partes del portal del apoderado

1. **Hoy:** estudiante seleccionado, fecha local, ingreso y aula separados, horas y estado del proceso. Ausencia nunca se muestra para una sesión inconclusa. Texto claro si no había clases o el vínculo ya no permite consulta.
2. **Resumen:** dos bloques, uno por control; filtro por año, mes o rango. Período inicial desde el comienzo de la matrícula en el año hasta hoy, no desde una fecha inventada.
3. **Calendario:** día con dos indicadores legibles y leyenda; texto/iconos además de color. Distinguir futuro, no lectivo, pendiente, en revisión, sin ingreso, presente y ausente. Los datos históricos de exención, si existen, requieren tratamiento explícito sin reclasificación automática (ADR-14).
4. **Historial:** fecha, sección histórica, ingreso, aula, puntualidad, justificación y corrección relevante. Paginación, detalle y constancia individual autorizada.

Selector para varios hijos; no compartir cuentas institucionalmente como solución. El apoderado no ve datos de otros estudiantes, motivo interno de discrepancia, contacto personal del docente ni auditoría sensible. Nombre del responsable escolar puede mostrarse por política institucional; base de privacidad: rol/área responsable en portal y nombre completo solo en supervisión interna.

La consulta carga datos al abrir, cambiar filtros o actualizar; no se requiere WebSocket, push ni polling permanente en fase 1. Indicar hora de actualización y estado del cierre. Un fallo de consulta no se representa como cero faltas.

## 4. Métricas exactas por alumno/período

Construir el universo de nuevas jornadas por calendario y matrícula efectiva, sin exenciones individuales (DEC-16). No sumar puerta+aula como días adicionales. El tratamiento de registros históricos de exención requiere decisión explícita antes de cambiar reportes.

**Aula:** P=presentes, A=ausentes, Q=pendientes/en revisión. Para porcentaje de asistencia sobre resultados concluidos: `100*P/(P+A)`; mostrar junto a él Q y cobertura `(P+A)/(P+A+Q)` cuando el denominador sea >0. Ausencias justificadas siguen dentro de A, desglosadas; una métrica alternativa exige nombre explícito. No anunciar asistencia de todo el período cuando existen pendientes ocultos.

**Puerta:** E=ingresos, N=sin ingreso en días concluidos normales; excluye jornadas en revisión, reportadas aparte. `100*E/(E+N)` se denomina «días con ingreso registrado», no «asistencia en aula». Jornadas todavía abiertas aparecen pendientes para esta tasa.

**Puntualidad:** T=tardíos, O=puntuales, U=indeterminados entre presentes/ingresos. `100*T/(T+O)` mide tardanza entre registros clasificables. Mostrar U; no convertir null/UNDETERMINED en puntual. Denominador cero = N/A. Redondear a dos decimales en presentación, conservar conteos enteros.

Ejemplo normativo para nuevas jornadas: aula P=8, A=2 (una justificada), Q=1: asistencia sobre concluidos 80 %, pendientes 1, cobertura 10/11=90.91 %. La falta justificada no convierte el resultado en 90 %.

## 5. Reportes y archivos

Reporte diario y período por alumno/sección/turno/nivel; responsable que abrió/cerró; modalidad QR/manual/contingencia; pendientes e incidencias. CSV y PDF; filtros y fecha de generación impresos. Exportación autorizada revalida acceso al crear y al descargar; URL temporal corta, objetos privados, vencimiento y auditoría. Neutralizar fórmulas CSV y datos peligrosos; 0 resultados produce vacío, no error ni informe engañoso.

Tutor exporta solo su sección; apoderado constancia del alumno vinculado. Exportaciones extensas son jobs recuperables; no sirven archivos previos a un usuario sin autorización vigente. La foto o código QR no debe figurar en un reporte estadístico ordinario.
