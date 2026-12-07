# ADR-20 — Vinculación por volante familiar, Portal Familiar de solo lectura y hoja de ruta Fase 2 (`DEC-23`)

**Estado:** DEC-23 confirmada por el propietario el 2026-11-25 («me gusta el hibrido», «recuerda que los padres deben solo observar a detalle de susu hijos», «primero seria telegram, y como segunda opcion seria app movil», «SI HAY TIEMPO CREAMOS LA APP, AHORA IMPLEMENTA LA PANTALLA, GUSRADA ESTAS DECIONES EN ENGRAM»).

**Actualización del 2026-12-03.** Tras probar la activación familiar, el propietario aprobó que todo vínculo nuevo se active con el código de un volante familiar. La decisión reemplaza las altas manuales y por Excel/CSV en Apoderados y vínculos.

## Contexto

En una institución de ~800 estudiantes (~600–800 familias), emitir invitaciones manuales una por una desde Administración es inviable operativamente, y al mismo tiempo no existe certeza previa de si el Excel entregado por cada colegio incluirá datos completos y actualizados de los apoderados. Además, en Fase 2 se requerirán notificaciones de ingreso en tiempo real sin asumir costos variables mensuales de WhatsApp Business API mientras la institución no decida contratarlos.

## Decisión (`DEC-23`)

1. **Vinculación en `ST-10` (Apoderados y vínculos, 4.ª pestaña dentro de `Estudiantes`):**
   - **Volantes QR familiares por lote o estudiante.**
     - Administración filtra el padrón del año lectivo vigente por nivel, grado, sección y estado de activación. Revisa los nombres y el número de hojas antes de emitir un PDF con una página A4 por estudiante. Cada página incluye los datos del estudiante, el QR familiar, el código manual, instrucciones y vencimiento.
     - El PDF cifrado se guarda con la emisión de los códigos. Administración con segundo factor puede volver a descargar el original mientras el lote esté vigente en el año actual. Reemitir un volante reemplaza el código anterior pendiente.
     - El apoderado escanea el QR o ingresa el código impreso en `/access?flow=family`. El servidor valida el código y vincula al estudiante de ese volante. Para vincular a otro hijo, activa su volante con el correo y la contraseña de la misma cuenta.
   - **Gestión y revocación.** Administración puede editar el contacto y revocar con auditoría los vínculos existentes y los códigos pendientes. Las rutas retiradas de alta e importación familiar responden `410 FAMILY_FLYER_REQUIRED` a las solicitudes autorizadas.

2. **Portal Familiar (`ST-26`, Pantalla 6 de 6 `DEC-20`) 100 % de solo lectura al detalle:**
   - Los apoderados únicamente observan al detalle la información de sus hijos con vínculo activo (selector de hermanos, estado de **Hoy** con Puerta y Aula separados, calendario mensual e historial diario con horas exactas).
   - Se retira del alcance del portal familiar el envío de solicitudes/justificaciones o edición de asistencia por parte del apoderado; toda justificación o corrección se gestiona institucionalmente por Administración (`ADMIN`).

3. **Hoja de ruta acordada para Notificaciones en Tiempo Real (Fase 2, costo variable \$0):**
   - **Prioridad 1 en Fase 2:** **Bot oficial de Telegram** (costo \$0 por mensaje, vinculación en 1 clic desde el portal familiar).
   - **Prioridad 2 en Fase 2 (si hay tiempo disponible):** **PWA / App móvil instalable con Web Push estándar (VAPID)** reutilizando el Portal Familiar web sin construir desde cero ni incurrir en costos de tiendas.
   - **Futuro opcional (asumido por el colegio):** **WhatsApp Business API oficial**, dejando desde Fase 1 en `ST-10` el celular normalizado (`+51`) y el indicador de contacto principal listos en base de datos.
