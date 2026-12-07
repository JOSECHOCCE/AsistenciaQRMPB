# 18. Despliegue, costos y operación

## 1. Entornos y entrega

DEV local con PostgreSQL y datos sintéticos; integración del proveedor aislada; STAGING sintético; PROD bajo cuentas institucionales autorizadas. Nunca compartir DB ni secretos de producción en pruebas. Documentar bootstrap, versiones fijadas, variables por nombre, migraciones, seed, build, arranque, worker y tests. CI: lint/tipos, unitarias, integración real, contratos, E2E críticos y auditoría documental.

Elegir hosting Node elegible y scheduler real; Supabase es candidato inicial, no contrato aprobado. No activar gastos ni billing por defecto. La ausencia de notificaciones reduce costos pero no elimina almacenamiento, internet, soporte o copias. Fuentes consultadas en documento 21; revalidar antes de desplegar.

## 2. Capacidad presupuestaria

Supabase Free publica 500 MB DB, 1 GB Storage y pausa por inactividad. Medir tablas+índices+eventos con datos del perfil de carga; no asumir que 800 alumnos caben indefinidamente. Vercel Hobby restringe uso a personal no comercial; resolver elegibilidad institucional o elegir alternativa. No repartir cuentas para eludir cuotas.

Estimar: ~320 000 resultados potenciales/año (800×200×2), eventos de corrección, auditoría, sesiones/previews y artefactos. 800 miniaturas de 100 KB ≈80 MB, pero fotos, PDFs, versiones y egreso aumentan consumo. Alertas configurables a 70/85/95 % del límite real; no purgar historia para esconder saturación.

Correo de acceso: elegir remitente, SMTP/API, volumen de invitaciones y recuperación; planificar altas por lotes y reservas para recuperar cuentas. No usar el SMTP de desarrollo como prueba de entrega masiva institucional.

## 3. Jobs mínimos

Apertura/materialización de jornadas y sesiones esperadas; cierre de puerta por turno; detección de sesiones de aula pendientes (sin cerrarlas); consumidores de outbox internos; exportación/importación; limpieza segura de temporales; respaldo; monitoreo. Idempotentes, con leases/checkpoints cuando corresponda, diagnóstico saneado y reanudación. No job que marque ABSENT por horario de aula sin revisión del responsable.

Ejecutar `npm run gate:closure:worker` como proceso persistente junto al servidor, con las variables de entorno `DATABASE_URL` y `SESSION_SECRET` del mismo entorno. Revisa cada cinco segundos el horario fijado para cada jornada de Puerta. Las jornadas sin horario fijado se cierran manualmente. La opción `--once` ejecuta un lote y termina. Para ensayar el proceso, usar una base sintética separada.

En una base local compartida, limitar el proceso al colegio de simulación con `npm run gate:closure:worker -- --school-id <UUID-del-colegio>`.

## 4. Copia y restauración

Base técnica de piloto: backup diario cifrado de DB y objetos privados, separado del proyecto primario, checksum/manifest, verificación de acceso y restauración ensayada. RPO propuesto 24 h y RTO 4 h, pendientes de aceptación institucional; no garantizan cero pérdida. Si el colegio requiere menor pérdida/tiempo, resolver frecuencia y recursos antes del lanzamiento.

DB backup no incluye necesariamente bytes de Storage. Restaurar con envíos de identidad/externos deshabilitados, comprobar conteos/FKs, muestras de fotos/carnets, vínculos, sesiones, eventos y idempotencia. Documentar punto recuperado y reconciliación de registros posteriores. Backup no equivale a alta disponibilidad.

## 5. Runbooks

| Incidente | Respuesta inicial | Recuperación verificable |
|---|---|---|
| Internet en puerta/aula | Mostrar no confirmado, evitar cola local, contingencia institucional. | Consultar operaciones inciertas y cargar contingencia con fuente separada. |
| DB caída | Bloquear escrituras, marcar ámbito afectado, alertar soporte. | Health real, reconciliar y reabrir acceso. |
| Docente abandona sesión | Mostrar OPEN pendiente, avisar internamente al tutor al consultar. | Transferencia/toma ADMIN y reconciliación; sin faltas automáticas. |
| QR extraviado | Revocar y emitir reposición. | Probar rechazo del anterior en ambos controles. |
| Cuenta comprometida | Desactivar/revocar, rotar secretos afectados, preservar auditoría. | Revisar alcance, recuperar acceso y comunicar por procedimiento institucional. |
| Cierre de puerta atrasado | Revisar jornada/incidentes y recuperar job. | No crear ausencias de aula. |
| Deploy defectuoso | Rollback de app compatible. | Comprobar esquema, operaciones pendientes y smoke crítico. |
| Cuota agotada | Mostrar dependencia afectada, mantener integridad. | Ampliación autorizada o ajuste legítimo de consumo. |

## 6. Métricas y transferencia

Latencias p50/p95/p99, error por contexto, sesiones sin cierre, operaciones inciertas, discrepancias, retraso de eventos, edad del backup y restauración, cuota DB/Storage y capacidad de correo de acceso. Sin nombres en alertas.

Antes de entrega: responsables nominales de soporte/datos, acceso institucional al repositorio/proveedores, secretos en gestor, manuales, capacitación y acta de aceptación. Definir quién paga/mantiene después del curso. No dejar el sistema dependiente de una cuenta personal del estudiante sin acuerdo de transferencia.
