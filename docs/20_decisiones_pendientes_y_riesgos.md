# 20. Decisiones pendientes, configuración y riesgos

## 1. Lo que no se vuelve a discutir

Independencia de controles; una asistencia de aula al día; primaria mañana/secundaria tarde; cuatro roles; tutor como asignación; ciclo iniciar/cerrar; familia con historial separado; notificaciones fase 2; generación con Figma Make y aprobación visual. Estos acuerdos están en documento 01.

DEC-16: todos los estudiantes esperados deben registrar asistencia; no se contemplan exenciones individuales en nuevas jornadas. La falta de ingreso se determina tras el cierre de puerta y no genera falta de aula. La adaptación de software y contratos permanece pendiente; ver [ADR-14](adr/ADR-14.md).

DEC-17: una lista de aula por sección y día, sin horas de aula configuradas por el administrador. Su adaptación técnica está pendiente; ver [ADR-15](adr/ADR-15.md).

DEC-18: al cerrar el aula, quien no tenga registro queda como «No registrado» y no se cuenta como falta. La adaptación del código, contratos y reportes está pendiente; el tratamiento de resultados históricos no se ha decidido. Ver [ADR-15](adr/ADR-15.md).

## 2. Pendientes sin inventar aprobaciones

| ID | Dato/decisión | Propuesta de trabajo | Cuándo bloquea | Responsable |
|---|---|---|---|---|
| DP-01 | Horas reales de ingreso por turno | Configurables para puerta; aula no requiere horas configuradas por el administrador (DEC-17). | Piloto real, no desarrollo. | Colegio |
| DP-02 | Procedimiento de puntualidad en aula | Resuelto: el propietario confirmó que no existe tardanza en aula. Adaptación técnica pendiente; no modifica puerta. | Implementación y aceptación operativa. | Colegio/propietario |
| DP-03 | Autoaprobación cuando registrador es tutor | Prohibida; ADMIN resuelve. | Si se pide permitirla, antes de cambiar regla. | Propietario |
| DP-04 | Plazo para solicitar/corregir historia | Mismo año abierto por defecto; ADMIN puede autorizar año cerrado con motivo. | Configuración real. | Colegio |
| DP-05 | Nombre, logo, secciones y formato del padrón (DEC-19) | Obtener encabezados y filas sintéticas con el formato del colegio. Confirmar código estable y si los niveles están en uno o varios archivos. | Compatibilidad con el archivo del colegio y piloto real. | Colegio |
| DP-06 | Responsable de datos, fundamento, conservación y proveedores | Completar ficha institucional; sin plazos legales inventados. | Carga real. | Colegio |
| DP-07 | Hosting, región, costo autorizado y continuidad | App Node portable; Supabase candidato; presupuesto operativo por acordar. | Despliegue real. | Propietario/colegio |
| DP-08 | Identidad/contacto familiar y recuperación alternativa | Email verificado + asistencia institucional documentada. | Alta real de familias sin correo. | Colegio |
| DP-09 | Objetivos RPO/RTO y disponibilidad aceptables | Piloto 24 h/4 h; disponibilidad medida en ventanas escolares. | Lanzamiento general. | Colegio |
| DP-10 | Soporte posterior al curso y titularidad de cuentas/código | Transferencia institucional documentada. | Entrega productiva. | Equipo/colegio |
| DP-11 | Fotos y verificación alternativa de identidad | Foto requerida para QR ordinario; excepción autorizada si falta. | Carnets reales y piloto. | Colegio |
| DP-12 | Canales y política de avisos fase 2 | Entrada principal, aula normal opcional, ausencias revisadas. | Solo fase 2. | Propietario/colegio |

Cada pendiente tiene evidencia y fecha de resolución en control. El agente no debe preguntar de nuevo algo confirmado, ni bloquear DB/pruebas sintéticas por falta del logotipo.

## 3. Riesgos con respuesta

| Riesgo | Mitigación | Evidencia de cierre |
|---|---|---|
| Duplicar controles como una sola asistencia | Tablas/casos separados y pruebas cruzadas. | Resultado independiente. |
| Falsas ausencias al olvidar cerrar | Sin autocierre de aula; panel de pendientes. | Ensayo de abandono. |
| Asignar tarde por hora de lista | Modos explícitos y fuente de puntualidad. | Caso ROLL_CALL. |
| Selección de sección equivocada | Ámbito, contexto visible y validación del padrón. | QR de otra sección rechazado. |
| Plan gratuito insuficiente | Medición y presupuesto antes de generalizar. | Capacidad probada. |
| Pérdida de soporte al terminar curso | Runbooks y transferencia. | Responsable acepta entrega. |
| Documentación divergente | Fuente única por tema, contratos y validador. | Auditoría sin referencias rotas. |
| IA declara trabajo sin evidencia | Estados iniciales pendientes y revisión de resultados. | Commit/comando/revisión verificables. |

## 4. Autoridad de los valores propuestos

TTLs, límites de tamaño, perfiles de carga, proveedor candidato y política conservadora de aprobación son DT. Se documentan para que el constructor tenga una base concreta; una aprobación de este paquete no sustituye la validación institucional de DP para producción. Cambios de negocio con impacto requieren presentar alternativa y actualizar documentos/tareas/pruebas afectados.
