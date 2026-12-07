# Sistema de asistencia escolar — documentación v3

**Versión 3.0 · 13 de octubre de 2026 · Documento de construcción en español.**

Este paquete define qué debe construir el agente del editor, cómo comprobarlo y qué evidencia debe entregar. Contiene especificación, contratos, diseño por realizar, tareas y criterios de aceptación. **El software todavía no está implementado; todas las tareas del producto comienzan pendientes.**

## El sistema que vamos a construir

Un sistema independiente para aproximadamente 800 estudiantes: primaria por la mañana y secundaria por la tarde. Su especialidad será el control de asistencia. Ebbiner fue una referencia; no existe integración ni dependencia con ese producto.

| Control | Qué registra | Cómo termina |
|---|---|---|
| Ingreso general | Una llegada diaria del estudiante a su turno, con identificación y confirmación. | Cierre de la jornada de puerta según horario; excepciones administrativas auditadas. |
| Asistencia en aula | Una sesión diaria por sección, preferiblemente a cargo del primer docente o personal autorizado. | El responsable revisa la lista y finaliza; después se tramitan correcciones autorizadas. |

Ambos controles son independientes. Entrar al colegio no marca presente en aula; registrar aula no crea ingreso en puerta. Una sesión de aula no iniciada o inconclusa queda pendiente, sin faltas automáticas. Un aula finalizada sigue disponible para consulta.

La asistencia en aula se toma en una sola lista por sección y día, no una vez por profesor. El administrador no configura horas de aula para pasar lista (DEC-17); la adaptación del sistema está pendiente. Ver [ADR-15](docs/adr/ADR-15.md).

Los roles son administrador, docente, personal de control y apoderado. El tutor es una asignación de un docente para una sección. El apoderado consulta hoy, resumen, calendario e historial de sus estudiantes. Los avisos automáticos de asistencia pertenecen a la fase 2; en fase 1 se preparan eventos internos y se ofrece el portal.

## Para ti: empieza por estas lecturas

1. [Guía e índice](docs/00_indice_y_guia.md): explica cómo se relacionan los archivos.
2. [Acuerdos y alcance](docs/01_vision_alcance_y_decisiones.md): distingue lo acordado de las propuestas técnicas.
3. [Asistencia diaria en aula](docs/06_asistencia_diaria_en_aula.md): el funcionamiento más importante de esta versión.
4. [Portal familiar y métricas](docs/07_supervision_y_portal_familiar.md): qué verá el apoderado y cómo se cuentan los días.
5. [Decisiones pendientes](docs/20_decisiones_pendientes_y_riesgos.md): datos del colegio que todavía no debemos inventar.

No necesitas aprobar cada archivo ni leer todos antes de revisar el flujo principal. Los valores técnicos propuestos son una base revisable; los datos institucionales se confirman antes del piloto o uso real, según su impacto.

## Para el agente de tu editor

1. Descomprime y copia **el contenido de esta carpeta** en la raíz del repositorio del proyecto. Si ya existe código o un AGENTS.md, conserva su historial y concilia instrucciones; no sobrescribas cambios sin revisión.
2. Mantén [AGENTS.md](AGENTS.md) en la raíz efectiva. Si tu editor no lo carga automáticamente, inclúyelo explícitamente en el contexto inicial.
3. Revisa [AGENTS.md](AGENTS.md) y [docs/adr/ADR-17.md](docs/adr/ADR-17.md) (la carpeta legada `prompts/` fue retirada por `DEC-20`).
4. Comienza por **T-FND-01** y sigue el [backlog por dependencias](backlog/00_indice.md). Usa la lectura específica de cada tarea, sus criterios positivos/negativos y sus contratos.
5. Registra trabajo y evidencia en [control/estado_implementacion.md](control/estado_implementacion.md). Una tarea escrita no es una tarea terminada.
6. Para frontend, Codex genera las pantallas desde la landing aprobada, con briefs individuales, aprobación concreta del diseño y validación posterior de la interfaz funcionando. Stitch MCP ya no es obligatorio.

La documentación no ordena iniciar gastos, cargar datos reales ni publicar un sistema sin la configuración y autorización necesarias. El agente puede avanzar en desarrollo reversible y datos sintéticos dentro de lo autorizado.

## Qué contiene

| Pieza | Contenido y propósito |
|---|---|
| `docs/` | Reglas funcionales, roles, arquitectura, datos, seguridad, operación y transferencia. |
| `docs/adr/` | 13 decisiones técnicas razonadas, con alternativas y consecuencias. |
| `backlog/` | 161 tareas: 156 de fase 1 y 5 de fase 2, con dependencias y aceptación. |
| `contracts/` | OpenAPI 3.1.1 con 129 operaciones, esquema de eventos, catálogo legible y plantillas de importación. |
| `design/` | Briefs y revisiones de pantallas generadas directamente (`prompts/stitch/` retirado por `DEC-20`). |
| `qa/` | 200 escenarios de aceptación planificados: 189 de fase 1 y 11 de fase 2. |
| `control/` | Trazabilidad de estado, evidencia, decisiones, aprobaciones y auditoría documental. |
| `tools/` | Validador reproducible de coherencia y contratos del paquete. |

Los 82 requisitos se dividen en 77 de fase 1 y 5 de fase 2. Estos conteos describen la cobertura planeada; no equivalen a pruebas superadas ni a calidad acreditada del producto.

## La regla de trabajo

Cada función debe poder seguirse así: **necesidad → requisito → regla/contrato → tarea → caso de aceptación → evidencia real**. La [matriz de trazabilidad](docs/22_matriz_de_trazabilidad.md) conecta esas piezas. Un cambio actualiza todas las afectadas; no se deja una regla distinta en un prompt o en un archivo antiguo.

La revisión de este paquete está en [control/INFORME_AUDITORIA.md](control/INFORME_AUDITORIA.md). Explica qué se comprobó y qué deberá demostrar la aplicación. Los [cambios respecto de v2](control/cambios_v2_v3.md) ayudan a revisar la evolución.

## Landing local

Correo de recuperación: [configuración y operación de SMTP y worker](docs/24_correo_de_identidad.md). Su guía incluye el recorrido local verificable y los datos privados requeridos para activar entrega externa autorizada.

La portada aprobada se sirve en `/` con `npm run dev`. Su referencia está en `public/landing/index.html` y su fotografía en `public/landing/unnamed.webp`. Las interacciones son demostraciones con datos ficticios; no guardan asistencia ni autentican. Se conservan los CDN de estilos, efectos y fuentes de la referencia; requieren conexión. La revisión y los límites están en [la evidencia T-UX-00-I](control/evidencias/T-UX-00-I.md).
