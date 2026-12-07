# 04. Catálogo de requisitos verificables

Cada requisito tiene aceptación positiva, negativa, tarea y casos QA. Todos comienzan pendientes de implementación. Fase 2 no condiciona la entrega de fase 1. Los detalles normativos están en el documento funcional referenciado; evitar duplicar reglas divergentes.

## RF-IAM-01 — Autenticación y sesión individual

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** Acceso con proveedor de identidad verificado, sesión segura y cuenta activa.

**Aceptación positiva:** Usuario válido accede a su contexto; logout revoca acceso posterior.

**Aceptación negativa:** Credencial inválida/cuenta desactivada no obtiene fichas ni resultados.

**Verificación:** `TC-IAM-01-P` y `TC-IAM-01-N`; tarea `T-IAM-01` más superficies relacionadas.

## RF-IAM-02 — Invitación y recuperación

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** Invitación de un uso, contacto verificado y recuperación institucional; correo de acceso separado de asistencia.

**Aceptación positiva:** Invitación vigente vincula cuenta prevista y queda consumida.

**Aceptación negativa:** Reutilizar token o recuperar cuenta mediante código de alumno no concede acceso.

**Verificación:** `TC-IAM-02-P` y `TC-IAM-02-N`; tarea `T-IAM-02` más superficies relacionadas.

## RF-IAM-03 — Roles, grants y revocación

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** Asignar cuatro roles y ámbitos vigentes desde ADMIN, con auditoría.

**Aceptación positiva:** Docente autorizado opera solo su sección en la vigencia.

**Aceptación negativa:** Grant vencido o rol alterado en cliente no autoriza confirmar.

**Verificación:** `TC-IAM-03-P` y `TC-IAM-03-N`; tarea `T-IAM-03` más superficies relacionadas.

## RF-IAM-04 — MFA y recuperación privilegiada

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** MFA ADMIN y autenticación reforzada para acciones sensibles según política técnica.

**Aceptación positiva:** Acción administrativa exige nivel autenticado requerido.

**Aceptación negativa:** Sesión sin MFA no modifica roles; recuperación no elimina controles por autoservicio inseguro.

**Verificación:** `TC-IAM-04-P` y `TC-IAM-04-N`; tarea `T-IAM-04` más superficies relacionadas.

## RF-SCH-01 — Estructura escolar anual

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [02](../docs/02_glosario_y_modelo_escolar.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md)

**Contrato:** Administrar años, niveles, grados, turnos y secciones con claves estables.

**Aceptación positiva:** Primaria mañana y secundaria tarde mantienen catálogos separados.

**Aceptación negativa:** Año inválido o sección duplicada no se guarda.

**Verificación:** `TC-SCH-01-P` y `TC-SCH-01-N`; tarea `T-SCH-01` más superficies relacionadas.

## RF-SCH-02 — Aulas físicas y uso

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [02](../docs/02_glosario_y_modelo_escolar.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md)

**Contrato:** Asignar salón a sección por turno/vigencia preservando identidad del grupo.

**Aceptación positiva:** Un salón admite grupos distintos mañana y tarde sin mezclar asistencia.

**Aceptación negativa:** Dos grupos no ocupan el mismo salón en vigencias/turnos incompatibles.

**Verificación:** `TC-SCH-02-P` y `TC-SCH-02-N`; tarea `T-SCH-02` más superficies relacionadas.

## RF-SCH-03 — Horarios versionados

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [02](../docs/02_glosario_y_modelo_escolar.md), [05](../docs/05_control_de_ingreso.md), [06](../docs/06_asistencia_diaria_en_aula.md)

**Contrato:** Configurar horarios de ingreso por turno; aula usa una lista por sección y día sin horas configuradas por el administrador (DEC-17). La modalidad de puntualidad de aula se decide por separado.

**Aceptación positiva:** Nueva versión afecta jornadas futuras y deja ejemplos de límites.

**Aceptación negativa:** Cambio de horario no recalcula historia ni permite apertura posterior al cierre.

**Verificación:** `TC-SCH-03-P` y `TC-SCH-03-N`; tarea `T-SCH-03` más superficies relacionadas.

## RF-SCH-04 — Calendario y suspensiones

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [02](../docs/02_glosario_y_modelo_escolar.md), [07](../docs/07_supervision_y_portal_familiar.md)

**Contrato:** Definir días lectivos, feriados y excepciones por ámbito con precedencia explícita.

**Aceptación positiva:** Día suspendido no aumenta faltas y conserva registros anteriores con motivo.

**Aceptación negativa:** Excepciones contradictorias de igual precedencia se rechazan.

**Verificación:** `TC-SCH-04-P` y `TC-SCH-04-N`; tarea `T-SCH-04` más superficies relacionadas.

## RF-SCH-05 — Docentes, tutores y reemplazos

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [06](../docs/06_asistencia_diaria_en_aula.md)

**Contrato:** Asignar primer registrador por día y tutor por vigencia; reemplazos temporales.

**Aceptación positiva:** Reemplazo obtiene acceso solo en fechas/secciones autorizadas.

**Aceptación negativa:** Docente sin asignación no inicia una sección ajena.

**Verificación:** `TC-SCH-05-P` y `TC-SCH-05-N`; tarea `T-SCH-05` más superficies relacionadas.

## RF-STU-01 — Gestión de estudiantes

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [09](../docs/09_datos_maestros_importacion_y_carnets.md), [12](../docs/12_modelo_de_datos_y_transacciones.md)

**Contrato:** Crear/editar la ficha de identidad y desactivar localmente con código único, motivo en la desactivación y control de versión.

**Aceptación positiva:** Desactivar revoca el QR, excluye al alumno de padrones nuevos e impide nuevos registros. La consulta histórica autorizada y los padrones ya fijados se conservan.

**Aceptación negativa:** Código duplicado y edición obsoleta se rechazan.

**Verificación:** `TC-STU-01-P` y `TC-STU-01-N`; tarea `T-STU-01` más superficies relacionadas.

## RF-STU-02 — Fotografía privada

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [09](../docs/09_datos_maestros_importacion_y_carnets.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** Validar, recodificar, retirar EXIF y mostrar miniatura bajo autorización.

**Aceptación positiva:** Foto permitida se visualiza solo por actor autorizado con URL breve.

**Aceptación negativa:** Archivo malicioso, foto ajena o URL vencida no se entrega.

**Verificación:** `TC-STU-02-P` y `TC-STU-02-N`; tarea `T-STU-02` más superficies relacionadas.

## RF-STU-03 — Asignación histórica del padrón de asistencia

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [02](../docs/02_glosario_y_modelo_escolar.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md), [12](../docs/12_modelo_de_datos_y_transacciones.md)

**Contrato:** Conservar el vínculo entre estudiante y sección anual del padrón del colegio, con vigencia sin solapamiento. La escritura se realiza al confirmar la importación (DEC-19).

**Aceptación positiva:** Un alumno importado es consultable por año, sección, turno y vigencia. Una diferencia de sección confirmada con vigencia futura conserva las asistencias y padrones previos.

**Aceptación negativa:** Matrícula incompatible o cambio silencioso del padrón abierto se rechaza.

**Verificación:** `TC-STU-03-P` y `TC-STU-03-N`; tarea `T-STU-03` más superficies relacionadas.

## RF-STU-04 — Preview de importación

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [09](../docs/09_datos_maestros_importacion_y_carnets.md)

**Contrato:** Validar la identidad y asignación de sección en una fila del padrón. La vista previa contrasta encabezados, códigos, año y sección y resume por grupo. Los otros tipos de carga conservan sus reglas.

**Aceptación positiva:** Preview enumera altas, coincidencias, diferencias y rechazos por fila antes de aplicar cambios.

**Aceptación negativa:** Fórmulas/macros, encabezados incompatibles y cruces de colegio se rechazan.

**Verificación:** `TC-STU-04-P` y `TC-STU-04-N`; tarea `T-STU-04` más superficies relacionadas.

## RF-STU-05 — Commit de importación

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [09](../docs/09_datos_maestros_importacion_y_carnets.md), [12](../docs/12_modelo_de_datos_y_transacciones.md)

**Contrato:** Aplicar selección explícita, revalidar y guardar identidad y asignación juntas por fila. Toda confirmación es idempotente.

**Aceptación positiva:** Reintentar la confirmación devuelve el informe guardado. Recargar el mismo padrón conserva el alumno y la asignación sin duplicados.

**Aceptación negativa:** Se bloquean conflictos surgidos desde el preview. Las filas rechazadas constan en el informe. La ausencia de un alumno en un archivo conserva su estado.

**Verificación:** `TC-STU-05-P` y `TC-STU-05-N`; tarea `T-STU-05` más superficies relacionadas.

## RF-STU-06 — Cierre del año de asistencia

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [02](../docs/02_glosario_y_modelo_escolar.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md)

**Contrato:** Cerrar el año de asistencia con control de versión y motivo, conservando la consulta histórica. El padrón del año siguiente se incorpora mediante RF-STU-04 y RF-STU-05.

**Aceptación positiva:** ADMIN confirma el cierre y el año permanece consultable con su padrón y asistencias históricas.

**Aceptación negativa:** Una operación con versión obsoleta o sobre un año cerrado se rechaza cuando intenta modificar su configuración o padrón.

**Verificación:** `TC-STU-06-P` y `TC-STU-06-N`; tarea `T-STU-06` más superficies relacionadas.

## RF-FAM-01 — Vínculos verificados

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** ADMIN verifica apoderado/estudiante con alcance histórico y vigencia.

**Aceptación positiva:** Un apoderado consulta varios hijos y un alumno tiene varios vínculos válidos.

**Aceptación negativa:** Saber nombre/DNI/código no crea vínculo ni acceso.

**Verificación:** `TC-FAM-01-P` y `TC-FAM-01-N`; tarea `T-FAM-01` más superficies relacionadas.

## RF-FAM-02 — Contactos y recuperación familiar

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md)

**Contrato:** Modificar contacto propio con verificación y asistencia institucional auditada.

**Aceptación positiva:** Nuevo contacto se usa después de verificación.

**Aceptación negativa:** Cambiar contacto no modifica vínculo, rol ni permisos de otros usuarios.

**Verificación:** `TC-FAM-02-P` y `TC-FAM-02-N`; tarea `T-FAM-02` más superficies relacionadas.

## RF-QR-01 — Emisión y activación segura

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [09](../docs/09_datos_maestros_importacion_y_carnets.md), [12](../docs/12_modelo_de_datos_y_transacciones.md)

**Contrato:** Emitir token opaco PENDING, preparar artefacto y activar atómicamente.

**Aceptación positiva:** Solo se activa credencial cuyo PDF privado utilizable existe.

**Aceptación negativa:** Fallo al generar PDF no deja al alumno sin su anterior carnet válido por accidente.

**Verificación:** `TC-QR-01-P` y `TC-QR-01-N`; tarea `T-QR-01` más superficies relacionadas.

## RF-QR-02 — Carnets individuales y lotes

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [09](../docs/09_datos_maestros_importacion_y_carnets.md), [15](../docs/15_experiencia_y_stitch_mcp.md)

**Contrato:** Generar/reimprimir PDF privado con plantilla visual aprobada y job para lote.

**Aceptación positiva:** Carnet legible se escanea en puerta y aula usando el mismo token.

**Aceptación negativa:** Descarga no autorizada o lote duplicado no expone ni emite credenciales adicionales.

**Verificación:** `TC-QR-02-P` y `TC-QR-02-N`; tarea `T-QR-02` más superficies relacionadas.

## RF-QR-03 — Revocación y reposición

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [05](../docs/05_control_de_ingreso.md), [06](../docs/06_asistencia_diaria_en_aula.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md)

**Contrato:** Revocar credencial e invalidar previews pendientes en ambos contextos.

**Aceptación positiva:** Reposición activa nueva versión y la anterior deja de validar.

**Aceptación negativa:** Token revocado entre preview y confirmación no produce registro.

**Verificación:** `TC-QR-03-P` y `TC-QR-03-N`; tarea `T-QR-03` más superficies relacionadas.

## RF-GAT-01 — Jornadas y padrón de puerta

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [02](../docs/02_glosario_y_modelo_escolar.md), [05](../docs/05_control_de_ingreso.md)

**Contrato:** Crear día por turno/calendario con snapshot de estudiantes esperados sin exenciones individuales en nuevas jornadas (DEC-16).

**Aceptación positiva:** Turnos mañana/tarde tienen controles propios.

**Aceptación negativa:** Día no lectivo o matrícula de otro turno no genera ingreso ordinario.

**Verificación:** `TC-GAT-01-P` y `TC-GAT-01-N`; tarea `T-GAT-01` más superficies relacionadas.

## RF-GAT-02 — Contexto de escaneo general

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [05](../docs/05_control_de_ingreso.md), [15](../docs/15_experiencia_y_stitch_mcp.md)

**Contrato:** Abrir contexto autenticado con cámara, punto y turno autorizado.

**Aceptación positiva:** Operador elige cámara y ve claramente puerta/turno.

**Aceptación negativa:** Permiso de cámara denegado no produce registro ni activa modo anónimo.

**Verificación:** `TC-GAT-02-P` y `TC-GAT-02-N`; tarea `T-GAT-02` más superficies relacionadas.

## RF-GAT-03 — Preview de ingreso

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [05](../docs/05_control_de_ingreso.md), [13](../docs/13_api_y_contratos.md)

**Contrato:** Resolver QR y congelar ficha mínima con foto y TTL; no registrar aún.

**Aceptación positiva:** QR válido muestra alumno correcto hasta confirmar/cancelar.

**Aceptación negativa:** QR desconocido o segundo carnet no reemplaza la ficha pendiente.

**Verificación:** `TC-GAT-03-P` y `TC-GAT-03-N`; tarea `T-GAT-03` más superficies relacionadas.

## RF-GAT-04 — Confirmación de ingreso

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [05](../docs/05_control_de_ingreso.md), [12](../docs/12_modelo_de_datos_y_transacciones.md)

**Contrato:** Persistir ingreso, evento y outbox con hora autoritativa y unicidad.

**Aceptación positiva:** Confirmación válida conserva hora observada y devuelve éxito tras commit.

**Aceptación negativa:** Revocación, expiración exacta o turno incorrecto impide guardar.

**Verificación:** `TC-GAT-04-P` y `TC-GAT-04-N`; tarea `T-GAT-04` más superficies relacionadas.

## RF-GAT-05 — Ingreso manual controlado

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [05](../docs/05_control_de_ingreso.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md)

**Contrato:** Buscar dentro de ámbito, verificar identidad y motivo, crear preview manual.

**Aceptación positiva:** Sin carnet registra método MANUAL y responsable.

**Aceptación negativa:** Identidad dudosa sin autorización adicional no se confirma ordinariamente.

**Verificación:** `TC-GAT-05-P` y `TC-GAT-05-N`; tarea `T-GAT-05` más superficies relacionadas.

## RF-GAT-06 — Cierre y calidad de puerta

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [05](../docs/05_control_de_ingreso.md), [18](../docs/18_despliegue_costos_y_operacion.md)

**Contrato:** Cerrar lecturas por horario, resolver previews previos y determinar automáticamente NO_ENTRY para estudiantes esperados sin ingreso confirmado; no generar ausencia de aula (DEC-16).

**Aceptación positiva:** Al cierre se identifica automáticamente la falta de ingreso de quienes no registraron; el job repetido cierra una vez y no crea ausencias de aula.

**Aceptación negativa:** Caída general marca revisión y no genera conclusiones falsas.

**Verificación:** `TC-GAT-06-P` y `TC-GAT-06-N`; tarea `T-GAT-06` más superficies relacionadas.

## RF-GAT-07 — Ingreso excepcional y contingencia

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [05](../docs/05_control_de_ingreso.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md)

**Contrato:** Solicitar llegada tras cierre/carga de contingencia; ADMIN decide.

**Aceptación positiva:** Ingreso aprobado conserva hora declarada y fecha de aprobación.

**Aceptación negativa:** Personal de control no aprueba su solicitud ni altera aula.

**Verificación:** `TC-GAT-07-P` y `TC-GAT-07-N`; tarea `T-GAT-07` más superficies relacionadas.

## RF-CLA-01 — Sesiones diarias esperadas

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [02](../docs/02_glosario_y_modelo_escolar.md), [06](../docs/06_asistencia_diaria_en_aula.md)

**Contrato:** Listar/materializar una sesión por sección/día con PLANNED y padrón aplicable.

**Aceptación positiva:** Docente ve sus secciones pendientes/abiertas/finalizadas.

**Aceptación negativa:** Sesión no iniciada nunca aparece como lista de ausentes.

**Verificación:** `TC-CLA-01-P` y `TC-CLA-01-N`; tarea `T-CLA-01` más superficies relacionadas.

## RF-CLA-02 — Inicio exclusivo de sesión

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [12](../docs/12_modelo_de_datos_y_transacciones.md)

**Contrato:** Iniciar atómicamente y fijar responsable y padrón; no exigir horas de aula configuradas por administrador (DEC-17). La modalidad queda sujeta a DP-02.

**Aceptación positiva:** Primer responsable autorizado obtiene sesión OPEN.

**Aceptación negativa:** Dos inicios concurrentes no crean sesiones ni dueños duplicados.

**Verificación:** `TC-CLA-02-P` y `TC-CLA-02-N`; tarea `T-CLA-02` más superficies relacionadas.

## RF-CLA-03 — Preview QR en aula

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [13](../docs/13_api_y_contratos.md)

**Contrato:** Validar carnet, alumno en padrón y propietario actual; congelar ficha.

**Aceptación positiva:** Alumno sin ingreso de puerta obtiene preview de aula válido.

**Aceptación negativa:** Alumno de otra sección y docente ajeno son rechazados.

**Verificación:** `TC-CLA-03-P` y `TC-CLA-03-N`; tarea `T-CLA-03` más superficies relacionadas.

## RF-CLA-04 — Presencia confirmada en aula

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [12](../docs/12_modelo_de_datos_y_transacciones.md)

**Contrato:** Guardar PRESENT/evento/outbox por alumno/jornada sin exigir puerta.

**Aceptación positiva:** Escaneo confirmado se recupera al recargar y no crea ingreso general.

**Aceptación negativa:** Doble clic o segunda lectura no suma otro día asistido.

**Verificación:** `TC-CLA-04-P` y `TC-CLA-04-N`; tarea `T-CLA-04` más superficies relacionadas.

## RF-CLA-05 — Presencia sin puntualidad de aula

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [07](../docs/07_supervision_y_portal_familiar.md)

**Contrato:** Registrar presencia sin calcular ni aceptar puntualidad de aula. Los resultados históricos se conservan; la adaptación técnica está pendiente.

**Aceptación positiva:** Se registra presencia sin clasificar puntualidad, independientemente de la hora o de horarios históricos.

**Aceptación negativa:** No se crean tardanzas ni declaraciones de puntualidad de aula; puerta conserva sus reglas.

**Verificación:** `TC-CLA-05-P` y `TC-CLA-05-N`; tarea `T-CLA-05` más superficies relacionadas.

## RF-CLA-06 — Registro manual de aula

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [09](../docs/09_datos_maestros_importacion_y_carnets.md)

**Contrato:** Identificar alumno del padrón y motivo con preview, sin carnet.

**Aceptación positiva:** Se guarda método/actor y no se altera pertenencia del alumno.

**Aceptación negativa:** Nombre libre fuera de padrón no crea alumno ni asistencia.

**Verificación:** `TC-CLA-06-P` y `TC-CLA-06-N`; tarea `T-CLA-06` más superficies relacionadas.

## RF-CLA-07 — Rectificación antes de cierre

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md)

**Contrato:** Invalidar registro equivocado dentro de sesión OPEN con motivo y versión.

**Aceptación positiva:** Alumno retirado vuelve a PENDING; evento original permanece.

**Aceptación negativa:** CLOSED o versión vieja rechaza la modificación ordinaria.

**Verificación:** `TC-CLA-07-P` y `TC-CLA-07-N`; tarea `T-CLA-07` más superficies relacionadas.

## RF-CLA-08 — Resumen de cierre

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [13](../docs/13_api_y_contratos.md)

**Contrato:** Producir resumen versionado de presentes y estudiantes sin registrar; estos últimos no pasan automáticamente a falta al cerrar (DEC-18). El tratamiento de datos históricos de exención queda pendiente (ADR-14).

**Aceptación positiva:** Responsable revisa los nombres de quienes quedarían como «No registrado».

**Aceptación negativa:** Preview QR pendiente o incidencia abierta bloquea preparación efectiva del cierre.

**Verificación:** `TC-CLA-08-P` y `TC-CLA-08-N`; tarea `T-CLA-08` más superficies relacionadas.

## RF-CLA-09 — Cierre atómico del aula

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [12](../docs/12_modelo_de_datos_y_transacciones.md)

**Contrato:** Cerrar con responsable/hora y conservar a los estudiantes sin registro como «No registrado», sin contarlos como falta (DEC-18). La adaptación técnica está pendiente.

**Aceptación positiva:** Una confirmación revisada produce CLOSED y mantiene a los estudiantes sin registro como «No registrado», sin crear faltas.

**Aceptación negativa:** Resumen obsoleto o registro concurrente impide cierre basado en conteos viejos.

**Verificación:** `TC-CLA-09-P` y `TC-CLA-09-N`; tarea `T-CLA-09` más superficies relacionadas.

## RF-CLA-10 — Transferencia y toma de control

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [06](../docs/06_asistencia_diaria_en_aula.md)

**Contrato:** Transferir a usuario elegible con aceptación; ADMIN puede tomar control motivado.

**Aceptación positiva:** Cambio de dueño invalida previews y conserva responsables previos.

**Aceptación negativa:** Dueño anterior no confirma con preview después de transferencia.

**Verificación:** `TC-CLA-10-P` y `TC-CLA-10-N`; tarea `T-CLA-10` más superficies relacionadas.

## RF-CLA-11 — Recuperación de sesión incompleta

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [18](../docs/18_despliegue_costos_y_operacion.md)

**Contrato:** Recuperar avance y señalar sesiones pendientes históricas sin autocierre.

**Aceptación positiva:** Tras pérdida de conexión se retoman registros comprometidos.

**Aceptación negativa:** Job nocturno no marca ausencias por abandono o por no iniciar.

**Verificación:** `TC-CLA-11-P` y `TC-CLA-11-N`; tarea `T-CLA-11` más superficies relacionadas.

## RF-CLA-12 — Reapertura administrativa

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md)

**Contrato:** Reabrir excepcionalmente con impacto, motivo, versiones y ciclos históricos.

**Aceptación positiva:** Ausencias automáticas vuelven a pendientes; correcciones aprobadas se conservan.

**Aceptación negativa:** Docente/tutor ordinario no reabre ni borra evidencia del cierre.

**Verificación:** `TC-CLA-12-P` y `TC-CLA-12-N`; tarea `T-CLA-12` más superficies relacionadas.

## RF-COR-01 — Solicitudes posteriores al cierre

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [10](../docs/10_correcciones_justificaciones_y_discrepancias.md)

**Contrato:** Registrar intención de cambio/justificación con contexto, motivo y evidencia privada.

**Aceptación positiva:** Docente presenta llegada posterior y apoderado justificación de su hijo.

**Aceptación negativa:** Solicitud no altera asistencia antes de la decisión.

**Verificación:** `TC-COR-01-P` y `TC-COR-01-N`; tarea `T-COR-01` más superficies relacionadas.

## RF-COR-02 — Decisión de corrección

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md), [12](../docs/12_modelo_de_datos_y_transacciones.md)

**Contrato:** Tutor resuelve aula de su sección y ADMIN ambos contextos, con versión y auditoría.

**Aceptación positiva:** Aprobar llegada cambia estado vigente solo del contexto solicitado.

**Aceptación negativa:** Autoaprobación, sección ajena o intento del tutor de editar puerta se rechaza.

**Verificación:** `TC-COR-02-P` y `TC-COR-02-N`; tarea `T-COR-02` más superficies relacionadas.

## RF-COR-03 — Justificaciones

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [02](../docs/02_glosario_y_modelo_escolar.md), [07](../docs/07_supervision_y_portal_familiar.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md)

**Contrato:** La justificación conserva presencia/puntualidad. Por DEC-16 no se contemplan exenciones individuales en nuevas jornadas; la adaptación del código y los contratos existentes permanece pendiente (ADR-14).

**Aceptación positiva:** Ausencia justificada sigue en total de ausencias con desglose.

**Aceptación negativa:** Justificar no transforma tarde en puntual ni ausencia en presencia.

**Verificación:** `TC-COR-03-P` y `TC-COR-03-N`; tarea `T-COR-03` más superficies relacionadas.

## RF-COR-04 — Enmienda de padrón

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [02](../docs/02_glosario_y_modelo_escolar.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md), [12](../docs/12_modelo_de_datos_y_transacciones.md)

**Contrato:** Previsualizar impacto y reconciliar snapshot de una jornada ya abierta con ADMIN.

**Aceptación positiva:** Alta omitida se añade con historia de quién corrigió y por qué.

**Aceptación negativa:** Reimportación no sustituye silenciosamente padrón/cierres ni duplica alumno en dos aulas.

**Verificación:** `TC-COR-04-P` y `TC-COR-04-N`; tarea `T-COR-04` más superficies relacionadas.

## RF-SUP-01 — Panel general por contexto

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md)

**Contrato:** Consultar puerta y sesiones por fecha/nivel/turno/sección con calidad y avance.

**Aceptación positiva:** ADMIN detecta pendientes y responsables reales.

**Aceptación negativa:** Error de consulta no muestra cero ausentes como resultado válido.

**Verificación:** `TC-SUP-01-P` y `TC-SUP-01-N`; tarea `T-SUP-01` más superficies relacionadas.

## RF-SUP-02 — Supervisión del tutor

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [07](../docs/07_supervision_y_portal_familiar.md)

**Contrato:** Consultar ambos controles, cierres e historial de su sección asignada.

**Aceptación positiva:** Tutor ve quién inició/cerró cada fecha sin editar puerta.

**Aceptación negativa:** Asignación revocada elimina acceso a secciones aunque sesión web siga abierta.

**Verificación:** `TC-SUP-02-P` y `TC-SUP-02-N`; tarea `T-SUP-02` más superficies relacionadas.

## RF-SUP-03 — Detección de discrepancias

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md)

**Contrato:** Comparar estados/versiones concluidos y generar casos internos idempotentes.

**Aceptación positiva:** ENTRY+ABSENT cerrado genera revisión sin acusar conducta.

**Aceptación negativa:** Aula pendiente o calidad en revisión no produce falsa discrepancia definitiva.

**Verificación:** `TC-SUP-03-P` y `TC-SUP-03-N`; tarea `T-SUP-03` más superficies relacionadas.

## RF-SUP-04 — Gestión de discrepancias

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md), [10](../docs/10_correcciones_justificaciones_y_discrepancias.md)

**Contrato:** Asignar, investigar, resolver/descartar y referenciar correcciones.

**Aceptación positiva:** Resolución conserva motivo y cambios de fuente asociados.

**Aceptación negativa:** Cerrar caso no inventa una asistencia faltante ni modifica ambos controles.

**Verificación:** `TC-SUP-04-P` y `TC-SUP-04-N`; tarea `T-SUP-04` más superficies relacionadas.

## RF-SUP-05 — Historial de responsables

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [06](../docs/06_asistencia_diaria_en_aula.md), [07](../docs/07_supervision_y_portal_familiar.md)

**Contrato:** Mostrar apertura, registros, transferencias, cierres/reaperturas y correcciones.

**Aceptación positiva:** Se identifica dueño real y autor de cada cambio.

**Aceptación negativa:** Cambio de nombre/rol actual no elimina identidad histórica de responsables.

**Verificación:** `TC-SUP-05-P` y `TC-SUP-05-N`; tarea `T-SUP-05` más superficies relacionadas.

## RF-POR-01 — Portal familiar hoy

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** Mostrar estudiantes vinculados y dos controles independientes de hoy.

**Aceptación positiva:** Seleccionar un hijo muestra sus estados y contexto de cierre.

**Aceptación negativa:** Cambiar ID no permite datos/fotos de otro estudiante.

**Verificación:** `TC-POR-01-P` y `TC-POR-01-N`; tarea `T-POR-01` más superficies relacionadas.

## RF-POR-02 — Resumen familiar separado

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md)

**Contrato:** Contar ingresos, presencia, ausencias, tardanzas, justificaciones y pendientes por contexto.

**Aceptación positiva:** Desde matrícula hasta hoy los totales no duplican jornadas.

**Aceptación negativa:** Días futuros o no lectivos no inflan faltas; registros históricos de exención no se reclasifican sin decisión explícita.

**Verificación:** `TC-POR-02-P` y `TC-POR-02-N`; tarea `T-POR-02` más superficies relacionadas.

## RF-POR-03 — Calendario familiar

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md), [15](../docs/15_experiencia_y_stitch_mcp.md)

**Contrato:** Calendario con dos estados por fecha, leyenda y detalle accesible.

**Aceptación positiva:** Un día muestra ingreso y aula con su estado independiente.

**Aceptación negativa:** No usa solo color ni convierte datos faltantes en ausencia.

**Verificación:** `TC-POR-03-P` y `TC-POR-03-N`; tarea `T-POR-03` más superficies relacionadas.

## RF-POR-04 — Historial y constancia familiar

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** Filtrar año/mes/rango, paginar y descargar constancia de estudiante propio.

**Aceptación positiva:** Cambio de sección conserva información histórica correcta.

**Aceptación negativa:** Vínculo revocado bloquea nueva descarga aunque export esté preparado.

**Verificación:** `TC-POR-04-P` y `TC-POR-04-N`; tarea `T-POR-04` más superficies relacionadas.

## RF-REP-01 — Cálculo de indicadores

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md)

**Contrato:** Implementar fórmulas y cobertura declaradas con pruebas de fixtures.

**Aceptación positiva:** P=8,A=2,Q=1,X=1 produce 80 % y cobertura 90.91 %.

**Aceptación negativa:** Denominador cero muestra N/A; justificada no se descuenta silenciosamente.

**Verificación:** `TC-REP-01-P` y `TC-REP-01-N`; tarea `T-REP-01` más superficies relacionadas.

## RF-REP-02 — Reportes autorizados

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md), [03](../docs/03_actores_roles_y_permisos.md)

**Contrato:** Filtrar períodos/ámbitos, mostrar snapshots, responsables y metodología.

**Aceptación positiva:** Tutor obtiene reporte solo de secciones vigentes autorizadas.

**Aceptación negativa:** Filtro manipulado o sección ajena no expande alcance.

**Verificación:** `TC-REP-02-P` y `TC-REP-02-N`; tarea `T-REP-02` más superficies relacionadas.

## RF-REP-03 — Exportación CSV

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** Generar exportación privada con filtros y neutralización de fórmulas.

**Aceptación positiva:** CSV conserva caracteres, datos y contexto seleccionado.

**Aceptación negativa:** Celda con fórmula no se exporta como instrucción ejecutable.

**Verificación:** `TC-REP-03-P` y `TC-REP-03-N`; tarea `T-REP-03` más superficies relacionadas.

## RF-REP-04 — Exportación PDF

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [07](../docs/07_supervision_y_portal_familiar.md), [15](../docs/15_experiencia_y_stitch_mcp.md)

**Contrato:** Generar reporte/constancia con plantilla aprobada, paginación y jobs.

**Aceptación positiva:** PDF legible declara filtros/fecha y funciona independientemente del CSV.

**Aceptación negativa:** Job/URL ajena no permite descargar datos privados.

**Verificación:** `TC-REP-04-P` y `TC-REP-04-N`; tarea `T-REP-04` más superficies relacionadas.

## RF-OPS-01 — Auditoría de negocio y seguridad

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [12](../docs/12_modelo_de_datos_y_transacciones.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** Eventos anexables con actor, objeto, instante, motivo y correlación saneada.

**Aceptación positiva:** Cada corrección/revocación/exportación queda investigable.

**Aceptación negativa:** Cuenta de app no edita/borrra auditoría ni registra QR/JWT/fotos crudos.

**Verificación:** `TC-OPS-01-P` y `TC-OPS-01-N`; tarea `T-OPS-01` más superficies relacionadas.

## RF-OPS-02 — Operaciones idempotentes inciertas

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [12](../docs/12_modelo_de_datos_y_transacciones.md), [13](../docs/13_api_y_contratos.md)

**Contrato:** Reservar claves, guardar resultado mínimo y consultar por clave conocida del cliente.

**Aceptación positiva:** Timeout después de commit recupera exactamente el recurso guardado.

**Aceptación negativa:** Misma clave con otro cuerpo devuelve conflicto sin segunda escritura.

**Verificación:** `TC-OPS-02-P` y `TC-OPS-02-N`; tarea `T-OPS-02` más superficies relacionadas.

## RF-OPS-03 — Outbox y consumidores internos

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [12](../docs/12_modelo_de_datos_y_transacciones.md), [17](../docs/17_eventos_y_preparacion_fase2.md)

**Contrato:** Publicar evento con commit; procesar con leases, fencing y deduplicación.

**Aceptación positiva:** Repetir consumidor actualiza una vez la proyección/incidencia.

**Aceptación negativa:** Worker con lease vencido no confirma encima de nuevo propietario.

**Verificación:** `TC-OPS-03-P` y `TC-OPS-03-N`; tarea `T-OPS-03` más superficies relacionadas.

## RF-OPS-04 — Separación de notificaciones futuras

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [01](../docs/01_vision_alcance_y_decisiones.md), [17](../docs/17_eventos_y_preparacion_fase2.md)

**Contrato:** Mantener eventos/puertos y ausencia de canales de asistencia en fase 1.

**Aceptación positiva:** Guardado/historial funciona sin proveedor push/WhatsApp/SMS.

**Aceptación negativa:** Prueba de fase1 no hace llamadas de envío de asistencia, incluso al cerrar aula.

**Verificación:** `TC-OPS-04-P` y `TC-OPS-04-N`; tarea `T-OPS-04` más superficies relacionadas.

## RF-OPS-05 — Panel y control de jobs

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [18](../docs/18_despliegue_costos_y_operacion.md)

**Contrato:** Administrar jobs, errores, reintentos con motivo y estado real.

**Aceptación positiva:** Reanudar importación/exportación/cierre no duplica efecto.

**Aceptación negativa:** Usuario no administrativo no invoca scheduler interno.

**Verificación:** `TC-OPS-05-P` y `TC-OPS-05-N`; tarea `T-OPS-05` más superficies relacionadas.

## RF-OPS-06 — Privacidad y retención

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [14](../docs/14_seguridad_privacidad_y_continuidad.md)

**Contrato:** Solicitudes verificadas, política por categoría, dry-run y ejecución autorizada.

**Aceptación positiva:** Simulación informa filas/objetos afectados sin borrarlos.

**Aceptación negativa:** Apoderado no ejecuta purga directa ni elimina datos ajenos.

**Verificación:** `TC-OPS-06-P` y `TC-OPS-06-N`; tarea `T-OPS-06` más superficies relacionadas.

## RF-OPS-07 — Respaldo completo

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [18](../docs/18_despliegue_costos_y_operacion.md)

**Contrato:** Respaldar DB/objetos/config necesaria, cifrar, verificar y separar destino.

**Aceptación positiva:** Manifest y checksum cubren fotos, carnets y relaciones.

**Aceptación negativa:** Dump SQL sin objetos no se declara copia completa.

**Verificación:** `TC-OPS-07-P` y `TC-OPS-07-N`; tarea `T-OPS-07` más superficies relacionadas.

## RF-OPS-08 — Restauración y reconciliación

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [18](../docs/18_despliegue_costos_y_operacion.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md)

**Contrato:** Restaurar aislado, verificar integridad y definir punto recuperado con envíos deshabilitados.

**Aceptación positiva:** Ensayo recupera ambos controles, vínculos y artefactos.

**Aceptación negativa:** Replay tras restore no despacha historial de asistencia ni invitaciones antiguas.

**Verificación:** `TC-OPS-08-P` y `TC-OPS-08-N`; tarea `T-OPS-08` más superficies relacionadas.

## RF-OPS-09 — Monitoreo y contingencia

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [18](../docs/18_despliegue_costos_y_operacion.md)

**Contrato:** Medir latencia, errores, pendientes, cuota y backups; protocolo institucional.

**Aceptación positiva:** Incidente distingue puerta/aula y mantiene resultados desconocidos visibles.

**Aceptación negativa:** Caída técnica no produce éxito local ni faltas automáticas.

**Verificación:** `TC-OPS-09-P` y `TC-OPS-09-N`; tarea `T-OPS-09` más superficies relacionadas.

## RF-OPS-10 — Despliegue reproducible

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [18](../docs/18_despliegue_costos_y_operacion.md)

**Contrato:** Entornos aislados, CI, migraciones, rollback compatible y secretos externos.

**Aceptación positiva:** Desde repositorio limpio se prepara entorno sintético documentado.

**Aceptación negativa:** No desplegar migración destructiva sin respaldo/reconciliación ni habilitar gastos.

**Verificación:** `TC-OPS-10-P` y `TC-OPS-10-N`; tarea `T-OPS-10` más superficies relacionadas.

## RF-OPS-11 — Manuales, capacitación y transferencia

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [18](../docs/18_despliegue_costos_y_operacion.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md)

**Contrato:** Entregar guías por rol, runbooks y propiedad institucional acordada.

**Aceptación positiva:** Operadores/tutores/familias completan recorridos del piloto.

**Aceptación negativa:** No declarar entrega si faltan responsable de soporte y recuperación probada.

**Verificación:** `TC-OPS-11-P` y `TC-OPS-11-N`; tarea `T-OPS-11` más superficies relacionadas.

## RNF-01 — Integridad y concurrencia

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [12](../docs/12_modelo_de_datos_y_transacciones.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md)

**Contrato:** Garantizar restricciones DB y commits coherentes en ambos contextos.

**Aceptación positiva:** Carreras de inicio/confirmación/cierre respetan invariantes.

**Aceptación negativa:** No certificar con mocks una transacción real ni aceptar cierre parcial.

**Verificación:** `TC-RNF-01-P` y `TC-RNF-01-N`; tarea `T-NF-01` más superficies relacionadas.

## RNF-02 — Seguridad por objeto

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [03](../docs/03_actores_roles_y_permisos.md), [14](../docs/14_seguridad_privacidad_y_continuidad.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md)

**Contrato:** Probar matriz rol×acción×ámbito×vigencia en API/archivos/jobs.

**Aceptación positiva:** Recurso propio autorizado y ajeno denegado bajo mismo endpoint.

**Aceptación negativa:** Service role/secretos no llegan al navegador ni habilitan rutas directas.

**Verificación:** `TC-RNF-02-P` y `TC-RNF-02-N`; tarea `T-NF-02` más superficies relacionadas.

## RNF-03 — Rendimiento y capacidad

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [11](../docs/11_arquitectura_c4.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md)

**Contrato:** Medir perfil de 800 alumnos con docentes y familias concurrentes.

**Aceptación positiva:** Reporte presenta p95/p99, errores, pool, dispositivo y condiciones.

**Aceptación negativa:** No confundir cinco lectores de puerta con toda la concurrencia del colegio.

**Verificación:** `TC-RNF-03-P` y `TC-RNF-03-N`; tarea `T-NF-03` más superficies relacionadas.

## RNF-04 — Accesibilidad y compatibilidad

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [15](../docs/15_experiencia_y_stitch_mcp.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md)

**Contrato:** Validar WCAG 2.2 AA aplicable, móvil/laptop, cámara y teclado.

**Aceptación positiva:** Recorridos críticos funcionan sin depender solo de color o sonido.

**Aceptación negativa:** API experimental ausente o cámara denegada presenta recuperación usable.

**Verificación:** `TC-RNF-04-P` y `TC-RNF-04-N`; tarea `T-NF-04` más superficies relacionadas.

## RNF-05 — Recuperación operativa

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [18](../docs/18_despliegue_costos_y_operacion.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md)

**Contrato:** Medir RPO/RTO y reconciliar resultados inciertos sin duplicar.

**Aceptación positiva:** Restauración y caída de red tienen evidencia reproducible.

**Aceptación negativa:** No confundir copia disponible con recuperación ensayada.

**Verificación:** `TC-RNF-05-P` y `TC-RNF-05-N`; tarea `T-NF-05` más superficies relacionadas.

## RNF-06 — Privacidad y minimización

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [14](../docs/14_seguridad_privacidad_y_continuidad.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md)

**Contrato:** Separar datos, reducir exposición y usar solo datos sintéticos en desarrollo.

**Aceptación positiva:** Logs, prompts, capturas y eventos no contienen menores reales ni secretos.

**Aceptación negativa:** Token QR/fotos públicas o reportes ajenos impiden aceptar entrega.

**Verificación:** `TC-RNF-06-P` y `TC-RNF-06-N`; tarea `T-NF-06` más superficies relacionadas.

## RNF-07 — Mantenibilidad y contratos

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [11](../docs/11_arquitectura_c4.md), [13](../docs/13_api_y_contratos.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md)

**Contrato:** Aplicar módulos, contratos/versiones, migraciones y trazabilidad.

**Aceptación positiva:** Cambio de regla identifica tareas, consumidores y pruebas afectados.

**Aceptación negativa:** No crear reglas distintas en UI/API ni editar producción sin historial.

**Verificación:** `TC-RNF-07-P` y `TC-RNF-07-N`; tarea `T-NF-07` más superficies relacionadas.

## RNF-08 — Observabilidad verificable

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [14](../docs/14_seguridad_privacidad_y_continuidad.md), [18](../docs/18_despliegue_costos_y_operacion.md)

**Contrato:** Instrumentar correlación y métricas sin PII; investigar un fallo entre capas.

**Aceptación positiva:** Operación fallida localizable por correlationId y eventos mínimos.

**Aceptación negativa:** No exponer nombres/tokens en dashboard técnico o alertas.

**Verificación:** `TC-RNF-08-P` y `TC-RNF-08-N`; tarea `T-NF-08` más superficies relacionadas.

## RNF-09 — Costo y sostenibilidad

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [18](../docs/18_despliegue_costos_y_operacion.md), [20](../docs/20_decisiones_pendientes_y_riesgos.md)

**Contrato:** Medir límites, hosting elegible, costos completos y responsable posterior.

**Aceptación positiva:** Presupuesto y capacidad reales se revisan antes de lanzamiento.

**Aceptación negativa:** Plan gratuito no se declara ilimitado ni SLA contratado.

**Verificación:** `TC-RNF-09-P` y `TC-RNF-09-N`; tarea `T-NF-09` más superficies relacionadas.

## RNF-10 — Diseño con referencia y aprobación visual

**Fase:** 1 · **Estado:** POR IMPLEMENTAR · **Reglas:** [15](../docs/15_experiencia_y_stitch_mcp.md)

**Contrato:** Cada superficie tiene referencia local verificable, revisión aprobada y fidelidad funcional.

**Aceptación positiva:** Evidencia conecta brief, resultado, aprobación y pantalla implementada.

**Aceptación negativa:** Referencia o aprobación ausente no habilita una pantalla; el silencio no es aprobación.

**Verificación:** `TC-RNF-10-P` y `TC-RNF-10-N`; tarea `T-NF-10` más superficies relacionadas.

## RF-F2-01 — Selección de canal y adopción

**Fase:** 2 · **Estado:** POR IMPLEMENTAR · **Reglas:** [17](../docs/17_eventos_y_preparacion_fase2.md), [20](../docs/20_decisiones_pendientes_y_riesgos.md)

**Contrato:** Elegir canal según familias, dispositivos, costos y requisitos de privacidad.

**Aceptación positiva:** Piloto de canal define cobertura, límites y responsables.

**Aceptación negativa:** No asumir un canal universal ni activar facturación sin autorización.

**Verificación:** `TC-F2-01-P` y `TC-F2-01-N`; tarea `T-F2-01` más superficies relacionadas.

## RF-F2-02 — Suscripción y preferencias

**Fase:** 2 · **Estado:** POR IMPLEMENTAR · **Reglas:** [17](../docs/17_eventos_y_preparacion_fase2.md)

**Contrato:** Vincular dispositivo/canal a apoderado verificado, revocable y por estudiante.

**Aceptación positiva:** Revocar vínculo/canal cancela envíos pendientes futuros.

**Aceptación negativa:** Código de alumno no permite suscribirse a notificaciones ajenas.

**Verificación:** `TC-F2-02-P` y `TC-F2-02-N`; tarea `T-F2-02` más superficies relacionadas.

## RF-F2-03 — Despacho de avisos

**Fase:** 2 · **Estado:** POR IMPLEMENTAR · **Reglas:** [17](../docs/17_eventos_y_preparacion_fase2.md)

**Contrato:** Consumir eventos elegibles desde fecha de activación con reintentos y caducidad.

**Aceptación positiva:** Aviso de ingreso incluye tardanza; ausencia exige cierre válido y política revisada.

**Aceptación negativa:** Activar canal no envía historia anterior ni ausencias ya corregidas.

**Verificación:** `TC-F2-03-P` y `TC-F2-03-N`; tarea `T-F2-03` más superficies relacionadas.

## RF-F2-04 — Estados de entrega y cambios

**Fase:** 2 · **Estado:** POR IMPLEMENTAR · **Reglas:** [17](../docs/17_eventos_y_preparacion_fase2.md)

**Contrato:** Procesar recibos verificados, cuotas, bajas, correcciones y métricas reales.

**Aceptación positiva:** Aceptado/entregado/consultado se distinguen cuando existe evidencia.

**Aceptación negativa:** Webhook falso/repetido no inventa recepción ni retrocede estado.

**Verificación:** `TC-F2-04-P` y `TC-F2-04-N`; tarea `T-F2-04` más superficies relacionadas.

## RF-F2-05 — Piloto de comunicación

**Fase:** 2 · **Estado:** POR IMPLEMENTAR · **Reglas:** [17](../docs/17_eventos_y_preparacion_fase2.md), [19](../docs/19_pruebas_calidad_y_aceptacion.md)

**Contrato:** Validar adopción, privacidad, latencia real y contingencias antes de ampliar.

**Aceptación positiva:** Familias reciben prueba consentida y entienden qué significa el aviso.

**Aceptación negativa:** No prometer presencia continua ni entrega instantánea universal.

**Verificación:** `TC-F2-05-P` y `TC-F2-05-N`; tarea `T-F2-05` más superficies relacionadas.
