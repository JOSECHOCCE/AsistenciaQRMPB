# 16. Catálogo de superficies y evidencia de diseño

El estado vigente y la aprobación de cada revisión se consultan en [control de implementación](../control/estado_implementacion.md) y [aprobaciones visuales](../control/aprobaciones_stitch.md). Por **[DEC-20 (ADR-17)](adr/ADR-17.md)** del 2026-11-24 se retiró la carpeta legada `prompts/` (Stitch/Figma Make) y se conservaron las superficies implementadas hasta esa fecha (`Landing`, `ST-00` a `ST-07` y `ST-11`). Las 23 superficies restantes se consolidan en **6 pantallas operativas reales** (`ST-12`, `ST-15`, `ST-08`, `ST-10`, `ST-23` y `ST-26`), descartando `ST-20`, `ST-22` y `ST-30..34`.

## Mapa vigente de pantallas de Fase 1 (DEC-20)

| ID canónico | Superficie real | Estado / Consolidación DEC-20 | Ubicación de brief |
|---|---|---|---|
| Landing + ST-00..ST-02, ST-04..ST-07, ST-11 | Portada, Acceso (`ST-01`, `ST-02`), Marco (`ST-00`), Horarios (`ST-04`), Estudiantes (`ST-05`), Padrón (`ST-06`), Importación (`ST-07`), Carnets QR (`ST-11`) | **CONSTRUIDAS Y VIGENTES** | `design/ST-00..07/`, `design/ST-11/` |
| ST-03 | Estructura escolar | **RETIRADA** por decisión del propietario (2026-11-30). Años lectivos en ST-04. | `design/ST-03/` |
| **ST-12** *(consolida ST-12 + ST-13 + ST-14)* | **Puerta: escaneo en vivo, confirmación e ingresos del día** | **PENDIENTE (Pantalla 1 de 6)** — cámara + ficha/foto + botón Confirmar en una sola vista, más pestaña de ingresos del día y registro sin carnet | `design/ST-12/` |
| **ST-15** *(consolida ST-15..19; descarta ST-20, ST-22)* | **Aula: lista diaria por sección y cierre** | **PENDIENTE (Pantalla 2 de 6)** — 1 lista diaria sin horarios de aula ni tardanza/falta (`DEC-17`/`DEC-18`), cierre con «No registrado» y consulta | `design/ST-15/` |
| **ST-08** *(consolida ST-08 + ST-09)* | **Personal, roles y asignaciones** | **PENDIENTE (Pantalla 3 de 6)** — cuentas de personal (admin, puerta, docentes) y asignación de turnos, secciones y tutorías | `design/ST-08/` |
| **ST-10** | **Apoderados y vínculos** | **PENDIENTE (Pantalla 4 de 6)** — vínculo verificado apoderado-estudiante y contacto validado (base de Fase 1 y notificaciones Fase 2) | `design/ST-10/` |
| **ST-23** *(consolida ST-21 + ST-23 + ST-24 + ST-25)* | **Supervisión diaria y reportes** | **PENDIENTE (Pantalla 5 de 6)** — resumen separado Puerta/Aula por turno/sección, justificaciones y exportación CSV/PDF | `design/ST-23/` |
| **ST-26** *(consolida ST-26 + ST-27 + ST-28 + ST-29)* | **Portal familiar unificado** | **PENDIENTE (Pantalla 6 de 6)** — selector de hijo(a), estado de Hoy (Puerta y Aula), calendario/historial mensual y contacto | `design/ST-26/` |
| ~~ST-30..ST-34, ST-20, ST-22~~ | Pantallas técnicas de infraestructura / plantillas / purga | **DESCARTADAS EN FRONTEND (`DEC-20`)** — sus garantías siguen activas en backend | — |

## ST-00 — Sistema visual y navegación

**Revisión actual:** [Propuesta local 01](../design/ST-00/revision-01.md), pendiente de aprobación explícita; sin inspección visual automática.

Establecer identidad institucional y distinguir contextos de trabajo.

**Elementos:** Roles activos; turno; fecha; navegación; botones; tablas; tipografía; tokens de color y espacio.

**Recorrido:** Seleccionar contexto; navegar sin perder la sección activa; conservar jerarquía de acciones.

**Estados específicos:** Cambio de rol; móvil estrecho; teclado; sesión expirada; sin permisos.

**Tareas:** T-UX-00-D y T-UX-00-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-01 — Inicio de sesión

**Revisión actual:** [Revisión 06 aprobada](../design/ST-01/revision-06.md) para integrar; el funcionamiento real se valida por separado en T-UX-01-I. La primera pantalla de acceso tras la landing sigue siendo ST-01.

Acceso individual seguro con mensajes claros.

**Elementos:** Correo; contraseña; mostrar contraseña; recuperación; mensaje de error genérico.

**Recorrido:** Ingresar; validar; dirigir según permisos; cerrar sesión.

**Estados específicos:** Credencial inválida; bloqueo temporal; cuenta desactivada; red caída; carga.

**Tareas:** T-UX-01-D y T-UX-01-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-02 — Invitación recuperación y MFA

Completar acceso verificado y proteger cuentas privilegiadas.

**Elementos:** Invitación; vigencia; nueva contraseña; código MFA; método de recuperación institucional.

**Recorrido:** Aceptar invitación; configurar/validar MFA; recuperar cuenta mediante canal verificado.

**Estados específicos:** Token vencido/usado; código inválido; correo no recibido; respuesta genérica; recuperación asistida.

**Tareas:** T-UX-02-D y T-UX-02-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-03 — Estructura escolar (retirada)

Dirección crea el año lectivo en ST-04. Al confirmar la importación del padrón en ST-07, el sistema agrega los grados y las secciones faltantes. [Evidencia de retiro](../control/evidencias/T-UX-03-I.md).

## ST-04 — Horarios y calendario

Configurar fechas de clase y horarios de ingreso por turno.

**Elementos:** Administración de años lectivos, calendario, días con y sin clases, turnos y horarios de apertura, tardanza y cierre de ingreso. No se configuran horas ni puntualidad para aula; ST-04 no gestiona exenciones individuales.

**Recorrido:** Abrir Administrar años para agregar un año antes de importar el padrón, editar sus datos o consultar el historial. Configurar fechas de clase y horarios de ingreso con vista previa y confirmación de los cambios.

**Estados específicos:** Horario inválido; fecha pasada de solo consulta; impacto que requiere revisión; conflicto de versión; permisos o servicio no disponibles.

**Tareas:** T-UX-04-D y T-UX-04-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-05 — Estudiantes y fotografía

Administrar identidad institucional con fotografía privada.

**Elementos:** Código; nombres; apellidos; estado; documento opcional; foto; validaciones de carga.

**Recorrido:** Buscar; crear; editar; cargar foto; desactivar con motivo.

**Estados específicos:** Sin foto; código duplicado; archivo rechazado; nombre largo; edición concurrente.

**Tareas:** T-UX-05-D y T-UX-05-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-06 — Padrón de estudiantes

Consultar qué estudiantes están habilitados para registrar asistencia por QR.

**Elementos:** Año lectivo, nivel, grado, sección, turno, búsqueda por nombre/código y acción Importar padrón.

**Recorrido:** Consultar el padrón y filtrar por grupo. Abrir la ficha en ST-05 para consulta individual o desactivación local. Iniciar la importación en ST-07.

**Estados específicos:** Padrón sin importar, búsqueda sin coincidencias, año cerrado de solo consulta, carga, error, desconexión, sesión vencida y permiso insuficiente.

**Tareas:** T-UX-06-D y T-UX-06-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-07 — Importación y revisión por fila

Importar el padrón entregado por el colegio y otros datos operativos con diagnóstico y confirmación explícita.

**Elementos:** Año de asistencia, archivo, mapeo, sección resuelta por fila, totales por grupo, altas, coincidencias, diferencias, rechazos y resultado.

**Recorrido:** Cargar; mapear; validar; revisar; confirmar parcial explícito o completo; descargar informe.

**Estados específicos:** Archivo peligroso; contactos repetidos; fila cambiada desde preview; reintento; trabajo detenido.

**Tareas:** T-UX-07-D y T-UX-07-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-08 — Usuarios roles y ámbitos

Asignar capacidades con límites visibles.

**Elementos:** Cuenta; roles; permiso; puerta/turno/sección; vigencias; motivo; MFA.

**Recorrido:** Invitar; asignar; revisar acceso efectivo; revocar.

**Estados específicos:** Grant vencido; cuenta inactiva; rol incompatible; cambio concurrente; revocación confirmada.

**Tareas:** T-UX-08-D y T-UX-08-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-09 — Docentes tutores y reemplazos

Designar responsables previstos y suplencias.

**Elementos:** Sección; tutor; primer docente por día; reemplazo; fechas; permisos derivados.

**Recorrido:** Asignar; comprobar cobertura; programar suplencia; revocar.

**Estados específicos:** Dos tutores titulares solapados; sustituto sin permiso; día sin responsable; vigencia terminada.

**Tareas:** T-UX-09-D y T-UX-09-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-10 — Apoderados y vínculos

Verificar a quién se permite consultar a cada menor.

**Elementos:** Contacto; cuenta; relación; estudiantes; verificado por; fechas; alcance histórico.

**Recorrido:** Crear contacto; verificar vínculo; invitar; revocar.

**Estados específicos:** Contacto sin cuenta; vínculo pendiente; hermanos; dos apoderados; intento de autovinculación.

**Tareas:** T-UX-10-D y T-UX-10-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-11 — Carnets y credenciales

Emitir y reponer identificaciones recuperables.

**Elementos:** Estudiante; estado credencial; versión; PDF; lote; diseño aprobado; motivo de revocación.

**Recorrido:** Previsualizar; emitir; esperar artefacto; descargar; reimprimir o reponer.

**Estados específicos:** PDF fallido; credencial PENDING; carnet revocado; lote parcial; sin foto.

**Tareas:** T-UX-11-D y T-UX-11-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-12 — Puerta contexto y cámara

Seleccionar punto/turno y preparar escaneo general.

**Elementos:** Punto; turno; jornada; estado de red; selector de cámara; permiso; ayuda de enfoque.

**Recorrido:** Abrir contexto autorizado; activar cámara; mostrar listo.

**Estados específicos:** Sin cámara; permiso denegado; turno equivocado; jornada cerrada/no lectiva; sesión expirada.

**Tareas:** T-UX-12-D y T-UX-12-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-13 — Puerta ficha y confirmación

Verificar identidad y confirmar llegada sin sustitución accidental.

**Elementos:** Foto; nombre; código; sección; hora observada; puntualidad; contador; confirmar; cancelar; búsqueda manual.

**Recorrido:** Detectar; congelar ficha; verificar; confirmar; mostrar resultado; liberar lector.

**Estados específicos:** QR ajeno/revocado; preview vencido; duplicado; timeout desconocido; identidad dudosa.

**Tareas:** T-UX-13-D y T-UX-13-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-14 — Puerta consulta y excepciones

Revisar ingresos y tramitar situaciones fuera del registro ordinario.

**Elementos:** Entradas; sin ingreso; calidad de jornada; solicitudes; hora declarada; motivos. Los datos históricos de exención requieren tratamiento específico pendiente (ADR-14).

**Recorrido:** Consultar; filtrar; solicitar excepción/contingencia; ADMIN decide.

**Estados específicos:** Cierre con previews previos; incidencia de red; solicitud rechazada; registro ya existente.

**Tareas:** T-UX-14-D y T-UX-14-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-15 — Selección de sección y sesión diaria

Iniciar el control correcto con un responsable identificado.

**Elementos:** Nivel; turno; grado/sección; salón informativo; fecha; responsable previsto/real; estados.

**Recorrido:** Filtrar pendientes; elegir sección; revisar padrón; iniciar.

**Estados específicos:** Sesión ya abierta por otro; sección finalizada; sin padrón; día no lectivo; autorización vencida.

**Tareas:** T-UX-15-D y T-UX-15-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-16 — Aula escaneo y presencia

Registrar presencia una vez al día con contexto estable.

**Elementos:** Sección; dueño; modo; foto; código; alumno; puntualidad; observación; confirmación; contadores.

**Recorrido:** Escanear; verificar; declarar puntualidad si procede; confirmar; continuar.

**Estados específicos:** Alumno de otra sección; sin ingreso de puerta permitido; duplicado; dueño cambiado; cierre concurrente.

**Tareas:** T-UX-16-D y T-UX-16-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-17 — Aula registro manual y rectificación abierta

Resolver carnet ausente u omisión antes de cerrar sin perder trazabilidad.

**Elementos:** Padrón acotado; foto; motivo; puntualidad; registro actual; versión.

**Recorrido:** Buscar; verificar; confirmar manual; invalidar un registro equivocado con motivo.

**Estados específicos:** Identidad dudosa; alumno fuera del padrón; sesión CLOSED; edición obsoleta; ya registrado.

**Tareas:** T-UX-17-D y T-UX-17-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-18 — Revisión y cierre del aula

Mostrar quiénes aún no tienen registro antes de finalizar.

**Elementos:** Presentes; estudiantes sin registrar; alertas; responsable; versión del resumen. Al cerrar, los estudiantes sin registro quedan como «No registrado» y no se cuentan como faltas (DEC-18). Los datos históricos de exención requieren tratamiento específico pendiente (ADR-14).

**Recorrido:** Preparar resumen; revisar pendientes; volver a registrar o confirmar cierre.

**Estados específicos:** Preview QR pendiente; resumen obsoleto; incidencia abierta; timeout; cierre ya realizado.

**Tareas:** T-UX-18-D y T-UX-18-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-19 — Sesión finalizada e historial

Consultar cierre y responsables sin habilitar escaneo ordinario.

**Elementos:** Estado; fechas; apertura; cierre; responsables; alumnos; métodos; ciclos; historial.

**Recorrido:** Ver resultados; consultar cambios; iniciar solicitud posterior autorizada.

**Estados específicos:** Sesión incompleta histórica; reapertura señalada; datos en revisión; acceso revocado.

**Tareas:** T-UX-19-D y T-UX-19-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-20 — Transferencia de responsable

Entregar el control de sesión sin dos propietarios concurrentes.

**Elementos:** Responsable actual; receptor elegible; motivo; vigencia; aceptación; toma administrativa.

**Recorrido:** Proponer receptor; esperar aceptación; aceptar; refrescar propiedad.

**Estados específicos:** Receptor sin permiso; transferencia cancelada; preview invalidado; dueño anterior bloqueado.

**Tareas:** T-UX-20-D y T-UX-20-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-21 — Solicitudes y decisiones

Revisar llegadas posteriores y justificaciones con contexto y evidencia.

**Elementos:** Tipo; estudiante; puerta/aula; antes/después; motivo; sustento; solicitante; decisión.

**Recorrido:** Presentar; revisar permisos y versión; aprobar/rechazar; mostrar efecto.

**Estados específicos:** Autoaprobación bloqueada; tutor intenta puerta; evidencia vencida; solicitud ya decidida.

**Tareas:** T-UX-21-D y T-UX-21-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-22 — Reapertura y enmienda de padrón

Reservar a ADMIN cambios excepcionales con impacto explícito.

**Elementos:** Sesión/ciclo; ausencias que vuelven a pendiente; correcciones preservadas; altas/bajas; motivo.

**Recorrido:** Simular impacto; revisar; confirmar versión; asignar responsable.

**Estados específicos:** Datos cambiaron; alumno con resultado en otra sección; operación repetida; falta de permiso.

**Tareas:** T-UX-22-D y T-UX-22-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-23 — Panel administrativo diario

Supervisar ambos turnos y distinguir pendientes de fallos.

**Elementos:** Fecha; nivel; turno; secciones; estados; responsables; avances; incidencias; salud resumida.

**Recorrido:** Filtrar; priorizar pendientes; abrir sesión/caso; asignar responsable.

**Estados específicos:** Aula sin iniciar; sesión abierta al día siguiente; red caída; consulta fallida; cero real.

**Tareas:** T-UX-23-D y T-UX-23-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-24 — Panel del tutor y discrepancias

Supervisar el grupo y revisar diferencias entre controles.

**Elementos:** Sección asignada; puerta y aula separadas; casos; responsables; solicitudes; historial.

**Recorrido:** Elegir fecha; revisar diferencia; investigar; vincular corrección; resolver.

**Estados específicos:** Asignación vencida; registro fuente corregido; aula pendiente; tutor sin permiso de edición de puerta.

**Tareas:** T-UX-24-D y T-UX-24-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-25 — Reportes e indicadores

Mostrar resultados comprensibles y exportar con ámbito controlado.

**Elementos:** Período; contexto; sección; presentes/ingresos; ausentes/sin ingreso; pendientes; cobertura; N/A; exportar.

**Recorrido:** Filtrar; consultar; ver metodología; exportar CSV/PDF; descargar privado.

**Estados específicos:** Denominador cero; revisión; exportación fallida; formato independiente; permiso revocado.

**Tareas:** T-UX-25-D y T-UX-25-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-26 — Familia estudiantes y hoy

Ofrecer una lectura clara del día para cada hijo.

**Elementos:** Selector de estudiante; fecha; ingreso; aula; hora; cierre; actualización; acceso a historial.

**Recorrido:** Seleccionar hijo; consultar dos controles; actualizar.

**Estados específicos:** Sin hijos vinculados; matrícula futura; no lectivo; aula pendiente; ingreso faltante con presencia de aula.

**Tareas:** T-UX-26-D y T-UX-26-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-27 — Familia resumen y calendario

Explorar el período sin mezclar controles ni ocultar pendientes.

**Elementos:** Año/mes/rango; dos bloques de totales; cobertura; calendario doble; leyenda textual.

**Recorrido:** Filtrar; leer resumen; elegir fecha; abrir detalle.

**Estados específicos:** Futuro; falta justificada; tardanza indeterminada; solo teclado; falla de carga. Los datos históricos de exención requieren tratamiento específico pendiente (ADR-14).

**Tareas:** T-UX-27-D y T-UX-27-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-28 — Familia historial y justificación

Consultar días concretos y presentar una petición sin editar datos.

**Elementos:** Fecha; sección histórica; puerta; aula; puntualidad; estado de justificación; sustento; constancia.

**Recorrido:** Filtrar; ver detalle; presentar petición; seguir estado; descargar constancia propia.

**Estados específicos:** Vínculo revocado; solicitud pendiente/rechazada; archivo rechazado; información corregida.

**Tareas:** T-UX-28-D y T-UX-28-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-29 — Perfil y contactos familiares

Mantener acceso y contacto propios verificados.

**Elementos:** Datos de cuenta; contacto; verificación pendiente; recuperación; sesiones.

**Recorrido:** Solicitar cambio; verificar; confirmar; consultar ayuda institucional.

**Estados específicos:** Token vencido; intento de cambiar vínculos/roles; contacto no verificado; sin correo usable.

**Tareas:** T-UX-29-D y T-UX-29-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-30 — Auditoría e historial administrativo

Investigar quién cambió qué con acceso mínimo.

**Elementos:** Actor; acción; objeto; fecha; motivo; correlación; antes/después saneado.

**Recorrido:** Filtrar; abrir evento; relacionar solicitud y cambio.

**Estados específicos:** Sin resultados; acceso denegado; PII restringida; evento no editable.

**Tareas:** T-UX-30-D y T-UX-30-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-31 — Operación jobs y recuperación

Ver salud, trabajos y capacidad sin confundir infraestructura con asistencia.

**Elementos:** Jobs; intentos; errores saneados; último backup; última restauración; cuotas; incidentes; reintento.

**Recorrido:** Detectar; abrir diagnóstico; seguir runbook; reintentar autorizado; verificar.

**Estados específicos:** Lease expirado; error de proveedor; cuota; backup incompleto; tarea pendiente.

**Tareas:** T-UX-31-D y T-UX-31-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-32 — Plantillas de carnet y reportes

Producir artefactos impresos legibles y consistentes.

**Elementos:** Carnet: nombre/foto/código/QR; reporte: filtros/fecha/paginación/leyenda.

**Recorrido:** Previsualizar; aprobar; generar; comprobar impresión y lectura.

**Estados específicos:** Nombre largo; foto ausente; múltiples páginas; QR con margen insuficiente; cero registros.

**Tareas:** T-UX-32-D y T-UX-32-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-33 — Estados transversales y ayuda

Mantener recuperación comprensible ante fallos y tareas frecuentes.

**Elementos:** Sin conexión; resultado desconocido; permiso denegado; sesión vencida; ayuda por rol.

**Recorrido:** Identificar situación; mostrar acción permitida; recuperar estado de servidor.

**Estados específicos:** Sin éxito local; datos privados ocultos; enlaces de ayuda; foco y anuncios accesibles.

**Tareas:** T-UX-33-D y T-UX-33-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.

## ST-34 — Privacidad y conservación

Revisar solicitudes y políticas con ejecución controlada.

**Elementos:** Categoría; política aprobada; plazo; fundamento; solicitud; simulación; afectados; ejecución.

**Recorrido:** Recibir solicitud; verificar; decidir; simular; ejecutar autorizado.

**Estados específicos:** Retención por controversia; política sin aprobación; solicitud ajena; resultado cambió desde simulación.

**Tareas:** T-UX-34-D y T-UX-34-I. Datos ficticios; reglas de los documentos funcionales prevalecen sobre ejemplos visuales.
