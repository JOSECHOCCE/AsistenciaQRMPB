# 19. Pruebas, calidad y aceptación

## 1. Estrategia por riesgo

Unitarias: calendario, umbrales, estados, permisos, denominadores. Integración con PostgreSQL real: constraints, rangos, cierre/registro, revocación/confirmación, idempotencia y leases. Contratos: OpenAPI/eventos y adapters. E2E: ingreso, aula, cierre, corrección, tutor y familia con diseños aprobados. Dispositivos reales: cámara, iluminación, conectividad, teclado y accesibilidad.

No usar mocks para certificar unicidad, RLS o concurrencia. Mocks solo para fallos controlados de proveedores. Un documento de casos no equivale a código de pruebas. La auditoría de este paquete valida documentación, no una aplicación existente.

## 2. Perfiles de carga propuestos

Seed de 800 estudiantes, dos niveles/turnos, 40 secciones sintéticas, 200 días, familias con hermanos, cambios de sección y datos límite. Puerta: 5 dispositivos a un ciclo/3 s (~1.67 confirmaciones/s), con preview separado. Aula: 40 sesiones abiertas y ráfaga agregada hasta 20 confirmaciones/s; 100 familias consultando, cierre y exportación concurrentes. Duración base 15 min después de calentamiento, reportando cold starts aparte. Ajustar al colegio real antes de afirmar capacidad.

Metas iniciales: API preview/confirm p95≤1 s y p99≤2.5 s; cierre de sección de hasta 50 alumnos p95≤2 s, error técnico <1 % en ensayo y cero duplicados/cierres parciales observados. Cámara/humano se miden aparte; no ocultar su tiempo bajo métrica de API. Metas son propuestas a comprobar, no resultados obtenidos.

## 3. Riesgos críticos

Independencia de controles; idempotencia tras respuesta perdida; persona/sección/turno correctos; permisos revocados; cierre con resumen obsoleto; transferencia mientras hay preview; reapertura y conteos; sesión no iniciada; importación concurrente; vínculo familiar revocado; exportación privada; horario/cambio de matrícula; puntualidad ROLL_CALL; restauración sin reproducción de eventos externos.

Casos por requisito en [catálogo QA](../qa/01_catalogo_casos.md), más escenarios cruzados. Cada tarea exige evidencia positiva y negativa proporcional. No inflar métricas con pruebas que repiten la implementación sin verificar comportamiento.

## 4. Definición de terminado

Artefacto/código presente; reglas y contratos cubiertos; casos pertinentes ejecutados; migración reproducible; permisos y errores revisados; evidencia de comando/entorno/resultado y commit; documentación actualizada; revisión visual aprobada y validación funcional cuando aplique. Pruebas omitidas o bloqueadas se declaran; no marcar completo por compilar o por tener capturas.

## 5. Gates de entrega

G0: coherencia documental y decisiones técnicas revisadas. G1: contratos/modelo/seguridad básicos. G2: recorrido puerta y aula con datos sintéticos. G3: correcciones, familia, tutor y operación. G4: regresión, carga, dispositivos y recuperación. G5: piloto autorizado y aceptación institucional. Una fase se define por criterios, no por cantidad de tareas.

## 6. Piloto

Elegir con el colegio una sección de primaria y otra de secundaria, un punto de puerta y familias autorizadas. Capacitar, verificar red/cámaras y reglas reales. Comparar contra registro institucional durante período acordado (propuesta 5 días lectivos), conciliar diariamente y medir. No usar datos reales antes de cerrar responsables/política/accesos.

Criterios: registros consistentes, explicación de discrepancias, tiempos aceptables medidos, permisos negativos comprobados, cierre incompleto no genera faltas, restauración ensayada y usuarios capaces de operar. Escalar por secciones/turnos sin relajar criterios. Documentar defectos, riesgos aceptados y soporte de continuidad.
