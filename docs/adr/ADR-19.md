# ADR-19 — Eliminación de tutorías/suplencias y operación automática por rol activo (`DEC-22`)

**Estado:** DEC-22 confirmada por el propietario el 2026-11-25 («que no haya eso de tutor de seccion es mas confuso solo debe existir rol de docente», «el sitema diariamente debe ya soltar toda la configuración no debe haber la necisdad de que el el ppersonal de puerta o docente tenga que hacer es configuraciones, el solo escoge la fecha y le da iniciar», «si eso tmbien debe verse en el backend»).

## Contexto

Con `DEC-21` (`ADR-18`) ya se eliminó la necesidad de asignar horarios fijos por docente para iniciar sesiones de aula. Mantener además una pestaña separada de *Tutorías, Primer registrador y Suplencias* (`ST-09`) y concesiones manuales con rangos de fechas (`scope_grants` por puerta/turno) añadía trámites administrativos repetitivos que no reflejan la operación real del colegio: en la práctica, Dirección/Administración gestiona los reportes y justificaciones, y tanto el personal de puerta como los docentes solo deben ingresar y encontrar la jornada de hoy lista para pulsar **Iniciar**.

## Decisión (`DEC-22`)

1. **Roles de personal simplificados (sin Tutor de sección, Primer registrador ni Suplencias):**
   - El personal del colegio opera únicamente con tres roles claros: **`ADMIN`** (Administrador), **`TEACHER`** (Docente) y **`CONTROL_STAFF`** (Control de puerta), manteniendo **`GUARDIAN`** (Apoderado) separado en `ST-10`.
   - Se retira definitivamente `ST-09` (tutorías, primeros registradores y suplencias) de la interfaz operativa y se centralizan la supervisión, aprobación de correcciones/justificaciones y exportación de reportes Excel/PDF en el rol **`ADMIN`** (`ST-23`). Si un docente requiere estadísticas o un Excel de un salón, los solicita a Administración.
   - El alta de personal se mantiene manual mediante invitación de un solo uso (72 h) en `ST-08` (sin importación masiva de personal por Excel en Fase 1).

2. **Operación diaria automática por rol activo en frontend y backend (sin configuración manual de ámbitos/grants):**
   - **Personal de puerta (`CONTROL_STAFF` activo):** tener el rol `CONTROL_STAFF` vigente en el colegio autoriza automáticamente al servidor a entregarle la configuración de puerta de hoy (puntos de puerta y turnos activos del colegio) y operar el escaneo y confirmación en `ST-12` sin requerir registros previos en `app.scope_grants`.
   - **Docente (`TEACHER` activo):** tener el rol `TEACHER` vigente en el colegio autoriza automáticamente al servidor a entregarle las secciones disponibles de hoy en `ST-15` (máximo 1 lista abierta simultánea por `DEC-21`) sin requerir registros en `app.section_staff_assignments` ni `app.scope_grants`.
   - **Garantías de seguridad preservadas:** la autorización sigue revalidándose en el servidor en cada solicitud (cuenta activa + pertenencia al colegio + rol vigente + canal Puerta/Aula habilitado por `DEC-20`). Suspender la cuenta o retirar el rol incrementa `session_epoch` / invalida el permiso y bloquea inmediatamente cualquier nueva escritura.

3. **Alcance técnico de adaptación:**
   - **Diseño (`T-UX-08-D`, Revisión 02):** `ST-08` pasa a una sola vista limpia (*Personal del colegio*) enfocada en invitar personal, ver estado/MFA, cambiar rol con MFA y motivo auditable, y suspender/reactivar cuentas.
   - **Integración (`T-UX-08-I`):** además de los endpoints `/api/v1/staff/*` y la vista integrada en `/workspace`, se adaptarán `GateService`, `gate_http.ts` y `WorkspaceService` en backend para que `CONTROL_STAFF` activo obtenga y opere automáticamente los puntos/turnos de puerta del colegio sin depender de `scope_grants` manuales (manteniendo las tablas históricas intactas sin migraciones destructivas).
