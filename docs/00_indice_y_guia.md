# 00. Guía de lectura y mantenimiento

La extensión de Markdown es `.md`. La calidad de esta especificación depende de que sea coherente, verificable y mantenible. Se separan temas para que el agente lea el contexto pertinente y cada regla tenga una fuente identificable.

## 1. Cómo trabajar sin perder el contexto

El propietario revisa alcance, flujos y pendientes. El agente comienza con AGENTS.md, README y la fundación del backlog; después abre las fuentes citadas en cada tarea. Los documentos técnicos no sustituyen las reglas escolares. Los briefs de diseño no pueden inventar permisos ni comportamientos.

Hay tres categorías: **DEC** recoge acuerdos; **DT/ADR** propone decisiones técnicas revisables; **DP** recoge decisiones institucionales pendientes. Horarios, padrón, nombres reales y autorización de servicios no se completan con ejemplos.

## 2. Índice de documentos

| Archivo | Resuelve |
|---|---|
| [01. Visión, alcance y decisiones](01_vision_alcance_y_decisiones.md) | Qué problema resolvemos, acuerdos confirmados y límites de cada fase. |
| [02. Glosario y modelo escolar](02_glosario_y_modelo_escolar.md) | Sección, salón, matrícula, turno, jornada y vigencia. |
| [03. Actores, roles y permisos](03_actores_roles_y_permisos.md) | Quién puede hacer qué y sobre qué estudiantes. |
| [04. Catálogo de requisitos](04_catalogo_de_requisitos.md) | 82 requisitos identificados con comportamiento y aceptación. |
| [05. Control de ingreso](05_control_de_ingreso.md) | Escaneo, confirmación, horarios, cierre general y excepciones. |
| [06. Asistencia diaria en aula](06_asistencia_diaria_en_aula.md) | Selección, dueño, registro, revisión, cierre, reemplazo y reapertura. |
| [07. Supervisión y portal familiar](07_supervision_y_portal_familiar.md) | Hoy, resumen, calendario, historial y fórmulas de métricas. |
| [08. Reglas y aceptación](08_reglas_y_casos_de_aceptacion.md) | Invariantes y decisiones que siempre debe respetar el producto. |
| [09. Datos maestros, importación y carnets](09_datos_maestros_importacion_y_carnets.md) | Padrón, fotos, matrícula histórica, credenciales y lotes. |
| [10. Correcciones y discrepancias](10_correcciones_justificaciones_y_discrepancias.md) | Solicitud, decisión, justificación y conservación de evidencia. |
| [11. Arquitectura](11_arquitectura_c4.md) | Responsabilidades del sistema y propuesta técnica modular. |
| [12. Modelo de datos](12_modelo_de_datos_y_transacciones.md) | Entidades, restricciones, transacciones y concurrencia. |
| [13. API y contratos](13_api_y_contratos.md) | Validación, autorización, versiones, idempotencia y errores. |
| [14. Seguridad y privacidad](14_seguridad_privacidad_y_continuidad.md) | Amenazas, información de menores y controles de acceso. |
| [15. Experiencia y diseño aprobado](15_experiencia_y_stitch_mcp.md) | Procedimiento de diseño, aprobación e integración verificable. |
| [16. Catálogo de superficies](16_catalogo_de_pantallas.md) | 35 superficies con recorrido, estados y brief individual. |
| [17. Preparación de fase 2](17_eventos_y_preparacion_fase2.md) | Eventos internos y límites de la futura comunicación familiar. |
| [18. Despliegue y operación](18_despliegue_costos_y_operacion.md) | Capacidad, costos, respaldo, restauración e incidentes. |
| [19. Pruebas y aceptación](19_pruebas_calidad_y_aceptacion.md) | Pruebas por riesgo, perfiles de carga, terminado y piloto. |
| [20. Decisiones pendientes](20_decisiones_pendientes_y_riesgos.md) | 12 pendientes con responsable y momento en que bloquean. |
| [21. Fuentes](21_fuentes_y_referencias.md) | Referencias primarias, fecha de consulta y límites. |
| [22. Matriz de trazabilidad](22_matriz_de_trazabilidad.md) | Relación entre requisitos, tareas, superficies y casos. |
| [23. Manual y transferencia](23_manual_operativo_y_transferencia.md) | Procedimientos por rol y lo necesario para entregar al colegio. |

## 3. Fuentes complementarias

- [Decisiones de arquitectura](adr/00_indice.md): explicar por qué se adopta cada base técnica.
- [Backlog](../backlog/00_indice.md): elegir trabajo elegible, con dependencias y resultado verificable.
- [API](../contracts/01_catalogo_api.md), [OpenAPI](../contracts/openapi.yaml) y [eventos](../contracts/eventos.schema.json): interfaces verificables.
- [Casos de aceptación](../qa/01_catalogo_casos.md): comportamiento que deberá demostrar el producto.
- [Estado](../control/estado_implementacion.md) y [evidencia](../control/plantilla_evidencia_tarea.md): lo que realmente se hizo.
- [Aprobaciones visuales](../control/aprobaciones_stitch.md): revisión exacta aprobada, sin aprobación por silencio.
- [Auditoría documental](../control/INFORME_AUDITORIA.md): comprobaciones de esta entrega.

## 4. Cambiar una regla de forma profesional

1. Describir el problema y la decisión; identificar DEC/DT/DP afectada y quién puede resolverla.
2. Cambiar primero la fuente funcional. Si modifica una decisión técnica importante, registrar ADR; conservar el anterior como sustituido.
3. Actualizar modelos, API/eventos, requisitos, tareas, casos y briefs afectados. Conservar IDs existentes salvo que cambie el significado.
4. Actualizar `control/catalogo_documental.json`, su matriz y el índice por dependencias. Es un espejo verificable; el validador detecta desalineaciones, no lo regenera automáticamente.
5. Ejecutar el validador documental y las pruebas de producto pertinentes. Una aprobación visual afectada debe revisarse de nuevo.
6. Guardar el cambio en control de versiones con motivo, evidencia y estado real.

## 5. Tamaño y orden de trabajo

Una tarea del backlog es una unidad de resultado, no una promesa de una hora de trabajo. Puede dividirse en subtareas con IDs derivados y evidencia, manteniendo la aceptación del padre. No estimar fechas de entrega por contar tareas. Integrar un recorrido completo cuando sus dependencias estén listas; el orden topológico no exige dejar toda la interfaz para el final.

Cuando falte una decisión, bloquear solo la conducta afectada y continuar trabajo independiente. El responsable institucional deberá resolver los DP antes del hito indicado; el agente no se convierte en director del colegio por poder editar archivos.

## 6. Estado al entregar este paquete

Especificación y revisión documental realizadas. Aplicación, migraciones, conexión Stitch, diseños, pruebas de producto, datos reales, piloto y despliegue: **no realizados aquí**. El manual describe procedimientos esperados y deberá completarse con la implementación validada.
