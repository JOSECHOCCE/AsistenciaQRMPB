# Backlog — 14 frontend

Estado inicial de todas las tareas: PENDING. El orden por dependencias del índice prevalece sobre el orden visual de este archivo. No ejecutar fase 2 por terminar fase 1.

## T-UX-00-D — Diseñar y aprobar Sistema visual y navegación

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE

**Requisitos:** RNF-04, RNF-10

**Dependencias:** [T-FND-06](00_fundacion.md)

**Objetivo:** Establecer identidad institucional y distinguir contextos de trabajo.

**Revisión aprobada 2026-10-27:** [ST-00 revisión 03](../design/ST-00/revision-03.md), con firma institucional sin logo, área de trabajo protagonista e interacciones breves. El propietario confirma «si a nusro sistema, rapido» al preguntar por integrar toda la pantalla en la aplicación real. [Evidencia](../control/evidencias/T-UX-00-D.md). Revisiones anteriores preservadas; integración y validación corresponden a T-UX-00-I.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-00 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-00-I — Integrar y validar Sistema visual y navegación

**Fase:** 1 · **Tipo:** UI · **Estado:** DONE (alcance de escritorio; revisión móvil postergada por el propietario)

**Requisitos:** RNF-04, RNF-10

**Dependencias:** [T-UX-00-D](14_frontend.md), [T-FND-04](00_fundacion.md)

**Entrega autorizada 2026-10-16:** integrar únicamente la landing aprobada, según instrucción posterior del propietario. El resto del sistema visual y navegación permanece pendiente; ver [evidencia](../control/evidencias/T-UX-00-I.md).

**Ampliación autorizada 2026-10-27:** «si a nusro sistema, rapido» aprueba integrar ST-00 revisión 03 en la aplicación real. Conectar sesión, navegación y contexto disponibles sin transferir datos ni controles ficticios de revisión. Mantener el ID T-UX-00-I y registrar su verificación por separado del diseño aprobado.

**Integración 2026-10-27:** `/workspace` y lectura propia `/api/v1/workspace`, conectados al login real; contextos y roles vigentes por colegio, MFA exigido, datos mínimos y cierre de sesión. 35/35 pruebas enfocadas y typecheck PASS; verificación independiente y corrección de conservación de sección cerradas. La implementación queda REVIEW para revisión del propietario, sin dar por implementados los módulos posteriores ni la interfaz de MFA. Ver evidencia T-UX-00-I.

**Revisión del propietario 2026-10-27:** «ST 00 PASA YA LO REVISE» aprueba la implementación revisada en escritorio. Recorrido básico de teclado comprobado con Tab y Enter en la cuenta demo de control; ver evidencia para el alcance exacto. Se cierra el alcance autorizado de escritorio. La revisión móvil se posterga por instrucción expresa del propietario y no se declara realizada.

**Objetivo:** Establecer identidad institucional y distinguir contextos de trabajo.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Cambio de rol; móvil estrecho; teclado; sesión expirada; sin permisos.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-01-D — Diseñar y aprobar Inicio de sesión

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE

**Revisión aprobada 2026-10-17:** [ST-01 revisión 06](../design/ST-01/revision-06.md), aprobada explícitamente para integrar por el propietario. La aprobación no cierra T-UX-01-I ni declara ST-00 aprobado. Ver [evidencia](../control/evidencias/T-UX-01-D.md).

**Requisitos:** RF-IAM-01, RNF-02

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Acceso individual seguro con mensajes claros.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-01 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-01-I — Integrar y validar Inicio de sesión

**Fase:** 1 · **Tipo:** UI · **Estado:** REVIEW

**Integración y actualización 2026-10-27:** revisión 06 conectada a identidad LOCAL; destino real `/workspace` integrado en `e14afce` y verificación MFA de cuentas enroladas integrada en `0fc4cc2`, con demos por rol y comprobaciones HTTP. Ver [evidencia](../control/evidencias/T-UX-01-I.md). Falta la validación final de escritorio del acceso; activación, recuperación y enrolamiento de MFA pertenecen a ST-02 y no se declaran implementados en esta tarea.

**Requisitos:** RF-IAM-01, RNF-02

**Dependencias:** [T-UX-01-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-IAM-01](01_identidad.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Acceso individual seguro con mensajes claros.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Credencial inválida; bloqueo temporal; cuenta desactivada; red caída; carga.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-02-D — Diseñar y aprobar Invitación recuperación y MFA

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE (alcance de escritorio; móvil postergado por el propietario)

**Diseño aprobado y cierre 2026-10-28:** [ST-02 revisión 01](../design/ST-02/revision-01.md), maqueta de escritorio en `public/design/st-02/index.html`, aceptada el 2026-10-27 con «ESTA BIEN GUARDA EN NEGRAM PARA MAS TARDE IMPLEMENTARLO». «okey adelante» autoriza retomar el cierre documental y versionado; [evidencia](../control/evidencias/T-UX-02-D.md). Sintaxis y estructura comprobadas. Móvil postergado. La maqueta no constituye integración ni ejecución real de identidad; T-UX-02-I es la siguiente tarea elegible y permanece PENDING.

**Requisitos:** RF-IAM-02, RF-IAM-04

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Completar acceso verificado y proteger cuentas privilegiadas.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-02 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-02-I — Integrar y validar Invitación recuperación y MFA

**Aprobación 2026-10-29:** el propietario indica «ST-02 DALO POR APROBADO PARA CONINUAR CON LA SIGUIENE PANATALLA». Escritorio aprobado; SMTP real permanece postergado y la tarea continúa REVIEW. Se autoriza avanzar a T-UX-03-D.

**Fase:** 1 · **Tipo:** UI · **Estado:** REVIEW

**Correo implementado y verificado:** cola cifrada PostgreSQL (migración 044), token/auditoría/preparación atómicos, SMTP con TLS, reintento estable y worker ejecutable. 24/24 pruebas enfocadas y typecheck PASS; recheck independiente: 2 PASS/3 omitidas por filtro, bloqueo resuelto. Entrega SMTP local y uso del enlace comprobados. [Guía de activación](../docs/24_correo_de_identidad.md). Pendientes: configuración SMTP real autorizada y revisión de escritorio. No falta implementar el adaptador ni se inicia otro ID.

**Continuación 2026-10-28:** «pues terminalo» autoriza completar correo de recuperación dentro de esta misma tarea: SMTP configurable, cola durable y prueba local sintética. Sin SMTP externo, credenciales reales ni cambios visuales autorizados; se conserva la revisión final de escritorio pendiente.

**Integración 2026-10-28:** revisión 01 adaptada a `/access`, con enlaces desde login, aceptación de invitación, nueva contraseña y enrolamiento/verificación MFA conectados a contratos reales. Consumo de tokens serializado en PostgreSQL, sesiones canónicas y MFA existente conservados; [evidencia](../control/evidencias/T-UX-02-I.md). Pruebas enfocadas, typecheck y verificación independiente aprobados tras corregir el reintento de código MFA. Recuperación solicitada responde 503 sin generar tokens porque falta configurar la cola/proveedor de correo institucional. No se declara envío ni aceptación completa de RF-IAM-02. Faltan la validación expresa de escritorio y resolver ese límite operativo; móvil postergado por el propietario. No iniciar otra tarea.

**Requisitos:** RF-IAM-02, RF-IAM-04

**Dependencias:** [T-UX-02-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-IAM-02](01_identidad.md), [T-IAM-04](01_identidad.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Completar acceso verificado y proteger cuentas privilegiadas.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Token vencido/usado; código inválido; correo no recibido; respuesta genérica; recuperación asistida.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-03-D — Diseñar y aprobar Estructura escolar y configuración

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE

**Revisión 02:** escritorio aprobado el 2026-11-05 por «implemena esa pantalla»; `public/design/st-03/index.html`, brief `design/ST-03/revision-02.md` y [evidencia](../control/evidencias/T-UX-03-D.md). Móvil postergado; integración separada.

**Requisitos:** RF-SCH-01, RF-SCH-02

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Configurar grupos y aulas físicas sin confundirlos.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-03 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-03-I — Integrar y validar Estructura escolar y configuración

**Fase:** 1 · **Tipo:** UI · **Estado:** REVIEW

**Requisitos:** RF-SCH-01, RF-SCH-02

**Dependencias:** [T-UX-03-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-SCH-01](02_estructura.md), [T-SCH-02](02_estructura.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Configurar grupos y aulas físicas sin confundirlos.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Grupo duplicado; salón ocupado en mismo turno; año cerrado; datos usados; vacío.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

**Continuación 2026-11-05:** revisión 02 aprobada por «implemena esa pantalla»; cierre de diseño `4d016e6`. Única tarea activa; especificación `odd/tasks/st-03-estructura-integrada.md`. Pruebas enfocadas y verificación independiente antes de declarar entrega.

**Entrega 2026-11-05:** integrada en `d296b4d`; 67 pruebas enfocadas, tipos y verificación independiente correctos. [Evidencia](../control/evidencias/T-UX-03-I.md). Falta revisión visual del propietario sobre la implementación; móvil y SMTP real postergados. No avanzar otro ID.

## T-UX-04-D — Diseñar y aprobar Horarios y calendario

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE

**Propuesta 2026-11-05:** revisión 02 de escritorio en `public/design/st-04/index.html`, con calendario ampliado, intervalos y detalle lateral; revisión 01 conservada. Pendiente de valoración y aprobación explícita. [Evidencia](../control/evidencias/T-UX-04-D.md). El propietario reiteró que no se hacen pruebas sobre prototipos; corresponden a implementación. No se autoriza integración por esta propuesta; móvil postergado.

**Decisión posterior 2026-11-05:** DEC-16 retira las exenciones individuales de nuevas jornadas y de ST-04. La siguiente propuesta priorizará calendario y horarios, con mensajes claros para incompatibilidades, mediante Figma Make. La referencia de Figma valorada por el propietario sigue sin aprobación de integración; adaptar código y contratos existentes es trabajo pendiente. Ver [ADR-14](../docs/adr/ADR-14.md).

**Propuesta posterior en Stitch:** ante el agotamiento de créditos de Figma, el propietario propuso usar Stitch. Se generó una propuesta de escritorio en un [proyecto privado](https://stitch.withgoogle.com/projects/353974042581631478) con prompt adaptado (`prompts/stitch/ST-04-stitch-2026.md`, retirado posteriormente por `DEC-20`); pendiente de valoración. La referencia de Figma se describió en texto, sin adjuntar imagen ni código. Esta propuesta no autoriza integración ni modifica el estado REVIEW.

**Requisitos:** RF-SCH-03, RF-SCH-04

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Configurar obligación de asistencia por contexto y fecha.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Preparar y explicar el alcance al propietario; generar/refinar ST-04 en Figma Make para escritorio con variantes pertinentes. Móvil queda postergado.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

**Aprobación 2026-11-07:** el propietario autorizó «ahora ntegralo» y aclaró que la pantalla aprobada determina las funciones de ST-04. Revisión vigente: `design/ST-04/revision-aprobada.md` y `design/ST-04/figma-preview`. Se conserva la validación visual de la implementación como aceptación posterior de T-UX-04-I. Diseño revisado estructuralmente; sin pruebas ni inspección visual automática del prototipo.

## T-UX-04-I — Integrar y validar Horarios y calendario

**Fase:** 1 · **Tipo:** UI · **Estado:** DONE

**Requisitos:** RF-SCH-03, RF-SCH-04

**Dependencias:** [T-UX-04-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-SCH-03](02_estructura.md), [T-SCH-04](02_estructura.md), [T-COR-03](08_correcciones.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Configurar fechas de clase y horarios de ingreso por turno.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: horario inválido; fecha pasada de solo consulta; impacto que requiere revisión; conflicto de versión.
4. Verificar el comportamiento funcional y presentar la implementación para validación visual del propietario. Móvil queda postergado.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas enfocadas y validación visual del propietario. Capturas solo si el propietario las solicita.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

**Cierre:** implementación aprobada por el propietario con «YA LO REVISE ESTA OK»; posteriormente indicó «OLVIDALO Y APRUEBALO TODO, GASTAS TOKENS DEMASIADO» respecto de la comprobación de teclado. Se cierra por su instrucción; la prueba de teclado real no se realizó. Evidencia: [T-UX-04-I](../control/evidencias/T-UX-04-I.md).

## T-UX-05-D — Diseñar y aprobar Estudiantes y fotografía

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE

**Requisitos:** RF-STU-01, RF-STU-02

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Administrar identidad institucional con fotografía privada.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-05 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

**Avance 2026-11-08:** revisión local 01 preparada para valoración del propietario; datos ficticios y sin integración. Referencia: [revisión ST-05](../design/ST-05/revision-01.md) y [evidencia](../control/evidencias/T-UX-05-D.md). Las pruebas se reservan para la implementación posterior a la aprobación.

**Aprobación 2026-11-08:** el propietario indicó «APRBADO IMPLEMENTALO» para la revisión vigente de ST-05. Evidencia: [T-UX-05-D](../control/evidencias/T-UX-05-D.md).

## T-UX-05-I — Integrar y validar Estudiantes y fotografía

**Fase:** 1 · **Tipo:** UI · **Estado:** DONE

**Requisitos:** RF-STU-01, RF-STU-02

**Dependencias:** [T-UX-05-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-STU-01](03_estudiantes.md), [T-STU-02](03_estudiantes.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Administrar identidad institucional con fotografía privada.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Sin foto; código duplicado; archivo rechazado; nombre largo; edición concurrente.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

**Cierre 2026-11-23:** integración y verificaciones enfocadas registradas en [T-UX-05-I](../control/evidencias/T-UX-05-I.md). El propietario aprobó la pantalla integrada («auebo pantalla 5») y ordenó cerrarla sin comprobación manual de teclado real («1 cierralo, eso de pruebas de teclado ya no debe haber para mas adelante»). T-UX-05-I queda DONE.

## T-UX-06-D — Diseñar y aprobar Padrón de estudiantes

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE

**Requisitos:** RF-STU-03

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Consultar el padrón de asistencia e iniciar la carga del archivo del colegio (DEC-19).

**Revisión 02 aprobada (2026-11-23):** [Propuesta ST-06](../design/ST-06/revision-02.md) aprobada explícitamente por el propietario («lo apruebo adelante lo que sigue»). Evidencia en [T-UX-06-D](../control/evidencias/T-UX-06-D.md). Integración separada en T-UX-06-I tras completar T-STU-03 (DEC-19).

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-06 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-06-I — Integrar y validar Padrón de estudiantes

**Fase:** 1 · **Tipo:** UI · **Estado:** DONE

**Cierre 2026-11-23:** `GET /api/v1/roster` y vista *Padrón de estudiantes* integrados en `7384cf2` dentro de `/workspace → Estudiantes`, con filtros reales, año cerrado en solo consulta, enlace a ficha ST-05 y aviso hacia ST-07. Aprobada explícitamente por el propietario («apruealo ya la pantalla 6»). Ver [evidencia](../control/evidencias/T-UX-06-I.md). Sin pruebas de frontend ni teclado manual por instrucción del propietario.

**Requisitos:** RF-STU-03

**Dependencias:** [T-UX-06-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-STU-03](03_estudiantes.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Consultar datos reales del padrón por año y contexto escolar con navegación a ficha e importación. La disponibilidad de la carga se valida en T-UX-07-I.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir padrón sin importar, filtros sin coincidencias, año cerrado de solo consulta y errores de sesión, permiso y conexión.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-07-D — Diseñar y aprobar Importación y revisión por fila

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE

**Revisión 01 aprobada (2026-11-23):** [Propuesta ST-07](../design/ST-07/revision-01.md) aprobada explícitamente por el propietario («me gusta integralo»). Evidencia en [T-UX-07-D](../control/evidencias/T-UX-07-D.md). Sigue adaptación backend (`T-STU-04`, `T-STU-05`) e integración en `T-UX-07-I`.

**Requisitos:** RF-STU-04, RF-STU-05

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Diseñar la carga del archivo del colegio con año seleccionado, mapeo, revisión por fila y totales por sección, y confirmación explícita.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-07 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-07-I — Integrar y validar Importación y revisión por fila

**Fase:** 1 · **Tipo:** UI · **Estado:** DONE

**Aprobación 2026-11-23:** integración `0434f16` (`/workspace → Estudiantes → Padrón de estudiantes → Importar padrón` sobre `/api/v1/imports/*`, `T-STU-04` `cd3e555` y `T-STU-05` `7868334`) aprobada explícitamente por el propietario («aprobada»). Verificación backend (`import-http.test.ts` 4/4 PASS), sintaxis JS, `typecheck` y revisión independiente de seguridad PASS; sin pruebas de frontend ni teclado manual por instrucción del propietario ([evidencia](../control/evidencias/T-UX-07-I.md)).

**Requisitos:** RF-STU-04, RF-STU-05

**Dependencias:** [T-UX-07-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-STU-04](03_estudiantes.md), [T-STU-05](03_estudiantes.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Importar el padrón de asistencia desde ST-06 y mostrar un informe por fila después de la confirmación del servidor.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir formato inválido, código repetido, sección desconocida, coincidencia, fila cambiada desde preview, reintento y trabajo detenido.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-08-D — Diseñar y aprobar Usuarios roles y ámbitos

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-IAM-03

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Asignar capacidades con límites visibles.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-08 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-08-I — Integrar y validar Usuarios roles y ámbitos

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-IAM-03

**Dependencias:** [T-UX-08-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-IAM-03](01_identidad.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Asignar capacidades con límites visibles.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Grant vencido; cuenta inactiva; rol incompatible; cambio concurrente; revocación confirmada.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-09-D — Diseñar y aprobar Docentes tutores y reemplazos

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-SCH-05

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Designar responsables previstos y suplencias.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-09 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-09-I — Integrar y validar Docentes tutores y reemplazos

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-SCH-05

**Dependencias:** [T-UX-09-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-SCH-05](02_estructura.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Designar responsables previstos y suplencias.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Dos tutores titulares solapados; sustituto sin permiso; día sin responsable; vigencia terminada.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-10-D — Diseñar y aprobar Apoderados y vínculos

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-FAM-01, RF-FAM-02

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Verificar a quién se permite consultar a cada menor.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-10 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-10-I — Integrar y validar Apoderados y vínculos

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-FAM-01, RF-FAM-02

**Dependencias:** [T-UX-10-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-FAM-01](04_familias.md), [T-FAM-02](04_familias.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Verificar a quién se permite consultar a cada menor.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Contacto sin cuenta; vínculo pendiente; hermanos; dos apoderados; intento de autovinculación.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-11-D — Diseñar y aprobar Carnets y credenciales

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE

**Revisión 02 aprobada (2026-11-24):** [Propuesta ST-11 revisión 02](../design/ST-11/revision-02.md) en `public/design/st-11/index.html` y [evidencia](../control/evidencias/T-UX-11-D.md), aprobada explícitamente por el propietario («integralo») tras retirar avisos meta de interacción. Sin pruebas de frontend por instrucción permanente; integración separada en `T-UX-11-I`.

**Requisitos:** RF-QR-01, RF-QR-02, RF-QR-03

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Emitir y reponer identificaciones recuperables.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-11 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-11-I — Integrar y validar Carnets y credenciales

**Fase:** 1 · **Tipo:** UI · **Estado:** DONE

**Cierre 2026-11-24:** aprobada explícitamente por el propietario («esta aprbada»). Integrada en `0029376` (`public/workspace/credentials.js`, `credentials.css`, `workspace.js`, `index.html`) conectada a `/api/v1/credentials/*` con generador PDF CR-80 privado real (`qr_matrix.ts`, `card_pdf_storage.ts`, `credential_http.ts`). 27/27 pruebas de backend (PostgreSQL real + límite HTTP), `typecheck`, sintaxis JS y verificación independiente de seguridad en **PASS** (cero pruebas de frontend por directiva permanente). [Evidencia](../control/evidencias/T-UX-11-I.md).

**Requisitos:** RF-QR-01, RF-QR-02, RF-QR-03

**Dependencias:** [T-UX-11-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-QR-01](05_credenciales.md), [T-QR-02](05_credenciales.md), [T-QR-03](05_credenciales.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Emitir y reponer identificaciones recuperables.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: PDF fallido; credencial PENDING; carnet revocado; lote parcial; sin foto.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-12-D — Diseñar y aprobar Puerta contexto y cámara

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE

**Revisión 01 aprobada (2026-11-24, DEC-20):** [Control de puerta unificado](../design/ST-12/revision-01.md) (`ST-12` + `ST-13` + `ST-14` consolidadas) en `public/design/st-12/index.html` y [evidencia](../control/evidencias/T-UX-12-D.md), aprobada explícitamente por el propietario («ya implementalo»). Sin pruebas de frontend por instrucción permanente; integración en `T-UX-12-I`.

**Requisitos:** RF-GAT-01, RF-GAT-02

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Seleccionar punto/turno y preparar escaneo general.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-12 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-12-I — Integrar y validar Puerta contexto y cámara

**Fase:** 1 · **Tipo:** UI · **Estado:** DONE

**Integración y cierre 2026-11-24 (`DEC-20`, consolida `ST-12` + `ST-13` + `ST-14`):** migración `049_attendance_channel_toggles.sql` (`gate_enabled`/`class_enabled` + `CHECK`, ensayada `down`/`up`), `GateService` endurecido (`resolveGateScope` por `schoolId`, bloqueos `FOR SHARE`/`FOR UPDATE`, idempotencia atómica en `confirmGate`, foto privada sin EXIF), 14 rutas `/api/v1/gate/*`, `WorkspaceService` con propagación de módulos activos y consola `SchoolGate` en `/workspace`. 74/74 pruebas backend (`gate-http` 6, `gate-gat-01..07` 62, `workspace-context` 6), `typecheck`, `node --check` y verificación independiente de seguridad Pasada 2 `PASS`. Cerrada directamente en `DONE` conforme a la regla permanente del propietario (evaluación UX integral con dataset sintético al concluir las 6 pantallas `DEC-20`). Ver [evidencia](../control/evidencias/T-UX-12-I.md).

**Requisitos:** RF-GAT-01, RF-GAT-02

**Dependencias:** [T-UX-12-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-GAT-01](06_puerta.md), [T-GAT-02](06_puerta.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Seleccionar punto/turno y preparar escaneo general.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Sin cámara; permiso denegado; turno equivocado; jornada cerrada/no lectiva; sesión expirada.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-13-D — Diseñar y aprobar Puerta ficha y confirmación

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-GAT-03, RF-GAT-04, RF-GAT-05

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Verificar identidad y confirmar llegada sin sustitución accidental.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-13 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-13-I — Integrar y validar Puerta ficha y confirmación

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-GAT-03, RF-GAT-04, RF-GAT-05

**Dependencias:** [T-UX-13-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-GAT-03](06_puerta.md), [T-GAT-04](06_puerta.md), [T-GAT-05](06_puerta.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Verificar identidad y confirmar llegada sin sustitución accidental.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: QR ajeno/revocado; preview vencido; duplicado; timeout desconocido; identidad dudosa.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-14-D — Diseñar y aprobar Puerta consulta y excepciones

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-GAT-06, RF-GAT-07

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Revisar ingresos y tramitar situaciones fuera del registro ordinario.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-14 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-14-I — Integrar y validar Puerta consulta y excepciones

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-GAT-06, RF-GAT-07

**Dependencias:** [T-UX-14-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-GAT-06](06_puerta.md), [T-GAT-07](06_puerta.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Revisar ingresos y tramitar situaciones fuera del registro ordinario.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Cierre con previews previos; incidencia de red; solicitud rechazada; registro ya existente.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-15-D — Diseñar y aprobar Selección de sección y sesión diaria

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** DONE

**Revisión aprobada 2026-11-25:** [ST-15 revisión 02](../design/ST-15/revision-02.md) (`public/design/st-15/`), consolidando `ST-15..ST-19` bajo `DEC-20` (`ADR-17`) y separación Docente / Monitor en Tiempo Real Admin bajo `DEC-21` (`ADR-18`). Aprobación explícita del propietario: «LO APRUEBO IMPLEMENTALO». Ver [evidencia](../control/evidencias/T-UX-15-D.md).

**Requisitos:** RF-CLA-01, RF-CLA-02

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Iniciar el control correcto con un responsable identificado.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-15 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-15-I — Integrar y validar Selección de sección y sesión diaria

**Fase:** 1 · **Tipo:** UI · **Estado:** DONE

**Integración y cierre 2026-11-25:** integrada la pantalla unificada `ST-15` (Vista Docente con pizarra gradual, candado de confirmación, límite 1 lista abierta por docente y cancelación con 0 registros + Vista Monitor en Tiempo Real Admin con `DEC-20`) en `/workspace` conectada a 17 endpoints `/api/v1/classroom/*` y `ClassroomService` endurecido (`DEC-18`/`DEC-20`/`DEC-21`). 143/143 pruebas enfocadas de backend, `typecheck`, `node --check` y verificación independiente de seguridad Pass 2 `PASS`. Cerrada directamente en `DONE` conforme a la instrucción del propietario del 2026-11-24. Ver [evidencia](../control/evidencias/T-UX-15-I.md).

**Requisitos:** RF-CLA-01, RF-CLA-02

**Dependencias:** [T-UX-15-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-CLA-01](07_aula.md), [T-CLA-02](07_aula.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Iniciar el control correcto con un responsable identificado.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Sesión ya abierta por otro; sección finalizada; sin padrón; día no lectivo; autorización vencida.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-16-D — Diseñar y aprobar Aula escaneo y presencia

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-CLA-03, RF-CLA-04, RF-CLA-05

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Registrar presencia una vez al día con contexto estable.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-16 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-16-I — Integrar y validar Aula escaneo y presencia

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-CLA-03, RF-CLA-04, RF-CLA-05

**Dependencias:** [T-UX-16-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-CLA-03](07_aula.md), [T-CLA-04](07_aula.md), [T-CLA-05](07_aula.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Registrar presencia una vez al día con contexto estable.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Alumno de otra sección; sin ingreso de puerta permitido; duplicado; dueño cambiado; cierre concurrente.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-17-D — Diseñar y aprobar Aula registro manual y rectificación abierta

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-CLA-06, RF-CLA-07

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Resolver carnet ausente u omisión antes de cerrar sin perder trazabilidad.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-17 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-17-I — Integrar y validar Aula registro manual y rectificación abierta

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-CLA-06, RF-CLA-07

**Dependencias:** [T-UX-17-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-CLA-06](07_aula.md), [T-CLA-07](07_aula.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Resolver carnet ausente u omisión antes de cerrar sin perder trazabilidad.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Identidad dudosa; alumno fuera del padrón; sesión CLOSED; edición obsoleta; ya registrado.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-18-D — Diseñar y aprobar Revisión y cierre del aula

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-CLA-08, RF-CLA-09

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Hacer explícito quién quedará ausente antes de finalizar.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-18 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-18-I — Integrar y validar Revisión y cierre del aula

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-CLA-08, RF-CLA-09

**Dependencias:** [T-UX-18-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-CLA-08](07_aula.md), [T-CLA-09](07_aula.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Hacer explícito quién quedará ausente antes de finalizar.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Preview QR pendiente; resumen obsoleto; incidencia abierta; timeout; cierre ya realizado.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-19-D — Diseñar y aprobar Sesión finalizada e historial

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-CLA-09, RF-CLA-11, RF-SUP-05

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Consultar cierre y responsables sin habilitar escaneo ordinario.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-19 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-19-I — Integrar y validar Sesión finalizada e historial

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-CLA-09, RF-CLA-11, RF-SUP-05

**Dependencias:** [T-UX-19-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-CLA-09](07_aula.md), [T-CLA-11](07_aula.md), [T-SUP-05](09_supervision.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Consultar cierre y responsables sin habilitar escaneo ordinario.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Sesión incompleta histórica; reapertura señalada; datos en revisión; acceso revocado.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-20-D — Diseñar y aprobar Transferencia de responsable

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-CLA-10

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Entregar el control de sesión sin dos propietarios concurrentes.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-20 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-20-I — Integrar y validar Transferencia de responsable

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-CLA-10

**Dependencias:** [T-UX-20-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-CLA-10](07_aula.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Entregar el control de sesión sin dos propietarios concurrentes.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Receptor sin permiso; transferencia cancelada; preview invalidado; dueño anterior bloqueado.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-21-D — Diseñar y aprobar Solicitudes y decisiones

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-COR-01, RF-COR-02, RF-COR-03

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Revisar llegadas posteriores y justificaciones con contexto y evidencia.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-21 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-21-I — Integrar y validar Solicitudes y decisiones

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-COR-01, RF-COR-02, RF-COR-03

**Dependencias:** [T-UX-21-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-COR-01](08_correcciones.md), [T-COR-02](08_correcciones.md), [T-COR-03](08_correcciones.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Revisar llegadas posteriores y justificaciones con contexto y evidencia.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Autoaprobación bloqueada; tutor intenta puerta; evidencia vencida; solicitud ya decidida.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-22-D — Diseñar y aprobar Reapertura y enmienda de padrón

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-CLA-12, RF-COR-04

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Reservar a ADMIN cambios excepcionales con impacto explícito.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-22 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-22-I — Integrar y validar Reapertura y enmienda de padrón

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-CLA-12, RF-COR-04

**Dependencias:** [T-UX-22-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-CLA-12](07_aula.md), [T-COR-04](08_correcciones.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Reservar a ADMIN cambios excepcionales con impacto explícito.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Datos cambiaron; alumno con resultado en otra sección; operación repetida; falta de permiso.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-23-D — Diseñar y aprobar Panel administrativo diario

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-SUP-01, RF-OPS-09

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Supervisar ambos turnos y distinguir pendientes de fallos.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-23 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-23-I — Integrar y validar Panel administrativo diario

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-SUP-01, RF-OPS-09

**Dependencias:** [T-UX-23-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-SUP-01](09_supervision.md), [T-OPS-09](12_operacion.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Supervisar ambos turnos y distinguir pendientes de fallos.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Aula sin iniciar; sesión abierta al día siguiente; red caída; consulta fallida; cero real.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-24-D — Diseñar y aprobar Panel del tutor y discrepancias

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-SUP-02, RF-SUP-03, RF-SUP-04

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Supervisar el grupo y revisar diferencias entre controles.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-24 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-24-I — Integrar y validar Panel del tutor y discrepancias

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-SUP-02, RF-SUP-03, RF-SUP-04

**Dependencias:** [T-UX-24-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-SUP-02](09_supervision.md), [T-SUP-03](09_supervision.md), [T-SUP-04](09_supervision.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Supervisar el grupo y revisar diferencias entre controles.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Asignación vencida; registro fuente corregido; aula pendiente; tutor sin permiso de edición de puerta.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-25-D — Diseñar y aprobar Reportes e indicadores

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-REP-01, RF-REP-02, RF-REP-03, RF-REP-04

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Mostrar resultados comprensibles y exportar con ámbito controlado.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-25 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-25-I — Integrar y validar Reportes e indicadores

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-REP-01, RF-REP-02, RF-REP-03, RF-REP-04

**Dependencias:** [T-UX-25-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-REP-01](11_reportes.md), [T-REP-02](11_reportes.md), [T-REP-03](11_reportes.md), [T-REP-04](11_reportes.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Mostrar resultados comprensibles y exportar con ámbito controlado.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Denominador cero; revisión; exportación fallida; formato independiente; permiso revocado.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-26-D — Diseñar y aprobar Familia estudiantes y hoy

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-POR-01

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Ofrecer una lectura clara del día para cada hijo.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-26 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-26-I — Integrar y validar Familia estudiantes y hoy

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-POR-01

**Dependencias:** [T-UX-26-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-POR-01](10_portal.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Ofrecer una lectura clara del día para cada hijo.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Sin hijos vinculados; matrícula futura; no lectivo; aula pendiente; ingreso faltante con presencia de aula.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-27-D — Diseñar y aprobar Familia resumen y calendario

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-POR-02, RF-POR-03

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Explorar el período sin mezclar controles ni ocultar pendientes.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-27 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-27-I — Integrar y validar Familia resumen y calendario

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-POR-02, RF-POR-03

**Dependencias:** [T-UX-27-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-POR-02](10_portal.md), [T-POR-03](10_portal.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Explorar el período sin mezclar controles ni ocultar pendientes.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Futuro; falta justificada; tardanza indeterminada; solo teclado; falla de carga. La presentación de exenciones históricas queda pendiente de decisión (DEC-16).
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-28-D — Diseñar y aprobar Familia historial y justificación

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-POR-04, RF-COR-01

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Consultar días concretos y presentar una petición sin editar datos.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-28 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-28-I — Integrar y validar Familia historial y justificación

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-POR-04, RF-COR-01

**Dependencias:** [T-UX-28-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-POR-04](10_portal.md), [T-COR-01](08_correcciones.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Consultar días concretos y presentar una petición sin editar datos.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Vínculo revocado; solicitud pendiente/rechazada; archivo rechazado; información corregida.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-29-D — Diseñar y aprobar Perfil y contactos familiares

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-FAM-02

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Mantener acceso y contacto propios verificados.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-29 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-29-I — Integrar y validar Perfil y contactos familiares

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-FAM-02

**Dependencias:** [T-UX-29-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-FAM-02](04_familias.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Mantener acceso y contacto propios verificados.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Token vencido; intento de cambiar vínculos/roles; contacto no verificado; sin correo usable.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-30-D — Diseñar y aprobar Auditoría e historial administrativo

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-OPS-01

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Investigar quién cambió qué con acceso mínimo.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-30 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-30-I — Integrar y validar Auditoría e historial administrativo

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-OPS-01

**Dependencias:** [T-UX-30-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-OPS-01](12_operacion.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Investigar quién cambió qué con acceso mínimo.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Sin resultados; acceso denegado; PII restringida; evento no editable.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-31-D — Diseñar y aprobar Operación jobs y recuperación

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-OPS-05, RF-OPS-07, RF-OPS-08, RF-OPS-09

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Ver salud, trabajos y capacidad sin confundir infraestructura con asistencia.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-31 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-31-I — Integrar y validar Operación jobs y recuperación

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-OPS-05, RF-OPS-07, RF-OPS-08, RF-OPS-09

**Dependencias:** [T-UX-31-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-OPS-05](12_operacion.md), [T-OPS-07](12_operacion.md), [T-OPS-08](12_operacion.md), [T-OPS-09](12_operacion.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Ver salud, trabajos y capacidad sin confundir infraestructura con asistencia.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Lease expirado; error de proveedor; cuota; backup incompleto; tarea pendiente.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-32-D — Diseñar y aprobar Plantillas de carnet y reportes

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-QR-02, RF-REP-04, RNF-10

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Producir artefactos impresos legibles y consistentes.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-32 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-32-I — Integrar y validar Plantillas de carnet y reportes

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-QR-02, RF-REP-04, RNF-10

**Dependencias:** [T-UX-32-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-QR-02](05_credenciales.md), [T-REP-04](11_reportes.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Producir artefactos impresos legibles y consistentes.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Nombre largo; foto ausente; múltiples páginas; QR con margen insuficiente; cero registros.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-33-D — Diseñar y aprobar Estados transversales y ayuda

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RNF-04, RF-OPS-11

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Mantener recuperación comprensible ante fallos y tareas frecuentes.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-33 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-33-I — Integrar y validar Estados transversales y ayuda

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RNF-04, RF-OPS-11

**Dependencias:** [T-UX-33-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-OPS-11](12_operacion.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Mantener recuperación comprensible ante fallos y tareas frecuentes.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Sin éxito local; datos privados ocultos; enlaces de ayuda; foco y anuncios accesibles.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-34-D — Diseñar y aprobar Privacidad y conservación

**Fase:** 1 · **Tipo:** DESIGN · **Estado:** PENDING

**Requisitos:** RF-OPS-06

**Dependencias:** [T-FND-06](00_fundacion.md), [T-UX-00-D](14_frontend.md)

**Objetivo:** Revisar solicitudes y políticas con ejecución controlada.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer brief individual, reglas y contratos de las funciones mostradas; recuperar la referencia visual local aprobada.
2. Generar/refinar directamente con Codex ST-34 y sus variantes de carga, error, permiso, móvil y escritorio.
3. Revisar datos, jerarquía y recorrido; presentar revisión concreta y registrar aprobación explícita.

**Aceptación positiva:** Diseño/variantes aprobados con archivo/revisión local verificable y prompt conservado.

**Negativo/fallo obligatorio:** Referencia o aprobación ausente deja REVIEW; no cierra por silencio ni exige Stitch MCP.

**Entregables:** Brief final, archivos/versiones locales y aprobación de la revisión.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.

## T-UX-34-I — Integrar y validar Privacidad y conservación

**Fase:** 1 · **Tipo:** UI · **Estado:** PENDING

**Requisitos:** RF-OPS-06

**Dependencias:** [T-UX-34-D](14_frontend.md), [T-FND-04](00_fundacion.md), [T-OPS-06](12_operacion.md), [T-UX-00-I](14_frontend.md)

**Objetivo:** Revisar solicitudes y políticas con ejecución controlada.

**Lectura necesaria:** [15](../docs/15_experiencia_y_stitch_mcp.md), [16](../docs/16_catalogo_de_pantallas.md).

**Pasos de implementación:**

1. Leer la revisión local aprobada y adaptar sus componentes a la aplicación.
2. Conectar contratos reales, validaciones, permisos y navegación sin cambiar reglas en cliente.
3. Cubrir estados específicos: Retención por controversia; política sin aprobación; solicitud ajena; resultado cambió desde simulación.
4. Probar recorrido funcional, teclado y responsive; mostrar implementación para validación.

**Aceptación positiva:** Pantalla fiel a revisión aprobada, datos/acciones reales y validación funcional registrada.

**Negativo/fallo obligatorio:** No mostrar éxito ficticio ni omitir estados críticos para parecer terminada.

**Entregables:** Código UI, pruebas de recorrido, captura sintética y validación.

**Evidencia y cierre:** registrar commit/archivos, comandos ejecutados, entorno, resultados, límites y próxima tarea elegible. No inventar pruebas realizadas ni aprobaciones. Si es diseño/documentación sin código, justificar pruebas no aplicables y registrar comprobaciones reales. Aplicar la definición de terminado de docs/19.
