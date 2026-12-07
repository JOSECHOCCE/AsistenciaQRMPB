# 08. Reglas transversales y casos de aceptación

## 1. Invariantes normativas

| Regla | Invariante |
|---|---|
| RN-01 | Puerta y aula se guardan y corrigen independientemente. |
| RN-02 | Una sesión diaria por sección y un resultado de aula por alumno/fecha. |
| RN-03 | Una llegada de puerta por alumno/fecha/turno. |
| RN-04 | No hay ausencia automática por no iniciar o abandonar una sesión. |
| RN-05 | Confirmación de identidad y commit preceden al éxito mostrado. |
| RN-06 | Fecha y hora autoritativas del servidor; hora declarada diferenciada. |
| RN-07 | Permisos por rol, objeto y vigencia, revalidados en escritura. |
| RN-08 | Cierre revisado, versionado y atómico; no escaneo ordinario después. |
| RN-09 | Corrección conserva pasado; justificación no cambia presencia ni puntualidad. |
| RN-10 | Cambios de matrícula/horario no reclasifican historia silenciosamente. |
| RN-11 | Comparación de controles no crea asistencias ni acusa conducta. |
| RN-12 | Una repetición segura no duplica asistencia/eventos. |
| RN-13 | Familias solo acceden a sus vínculos vigentes autorizados. |
| RN-14 | No hay notificaciones de asistencia en fase 1. |
| RN-15 | Diseño visible deriva de la referencia local aprobada y cuenta con revisión humana explícita. |
| RN-16 | No se usa información real de menores en prompts, fixtures ni evidencia pública. |

## 2. Tabla de decisión de cierre

| Condición | Acción |
|---|---|
| Sesión PLANNED | No cerrar; iniciar o tramitar reconciliación histórica autorizada. |
| OPEN con previews QR pendientes | Esperar/cancelar explícitamente; solicitar nuevo resumen. |
| OPEN con incidencias de registro sin resolver | Bloquear cierre ordinario y remitir a revisión. |
| OPEN con resumen vigente y responsable autorizado | Cierre atómico. |
| Versión de sesión/padrón cambió | 409; revisar nuevo resumen. |
| CLOSED, misma clave de cierre | Devolver cierre existente. |
| CLOSED, nueva confirmación de asistencia | 409 SESSION_CLOSED; ofrecer solicitud autorizada. |
| Cuenta/permiso revocado | 403; no consumir preview ni cambiar asistencia. |

## 3. Escenarios de referencia

- Dado alumno con matrícula válida y sin ingreso en puerta, cuando el docente confirma QR en su sesión OPEN, entonces PRESENT de aula; puerta continúa sin registro.
- Dado alumno con entrada en puerta, cuando nadie inicia su aula, entonces aula PENDING; nunca ABSENT por el ingreso faltante o existente.
- Dados dos dispositivos que inician la misma sección/día, cuando compiten, entonces una sesión y un propietario; el segundo recibe estado de conflicto recuperable.
- Dado resumen de cierre con tres pendientes, cuando se confirma un alumno antes del cierre, entonces el resumen anterior ya no es válido.
- Dado cierre con alumnos esperados pendientes, cuando el commit termina, entonces esos alumnos son ABSENT sin horas de llegada ficticias y se registra el responsable.
- Dado aula CLOSED, cuando el alumno llega tarde, entonces el escáner normal rechaza; una solicitud aprobada actualiza aula y no toca puerta.
- Dado ROLL_CALL iniciada después del horario, cuando un alumno ya estaba presente, entonces no se le atribuye tardanza por la hora de lectura.
- Dado cambio de tutor, cuando el anterior intenta consultar, entonces no mantiene acceso por un token de sesión antiguo.
- Dado apoderado vinculado a A, cuando solicita B por ID o exportación, entonces no recibe datos ni confirmación innecesaria de existencia.
- Dado timeout después del commit, cuando se consulta la clave de operación, entonces se obtiene el resultado sin duplicar.

Los escenarios detallados y sus tareas se generan en [qa/01_catalogo_casos.md](../qa/01_catalogo_casos.md). Son especificación, no pruebas ejecutadas.
