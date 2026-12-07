# ADR-18 — Pizarra gradual de secciones en aula, límite de una lista activa por docente y separación de vistas Docente / Administrador (`DEC-21`)

**Estado:** DEC-21 confirmada por el propietario el 2026-11-24.

## Contexto

En los colegios peruanos (Primaria y especialmente Secundaria con rotación de docentes por horas y apoyo de auxiliares de educación), exigir al administrador mantener horarios fijos por día y hora de qué docente exacto abre cada sección genera fricción operativa y bloquea la toma de lista cuando hay permisos o suplencias. Al mismo tiempo, mostrar múltiples secciones activables en la misma pantalla de trabajo del docente induce aperturas simultáneas o por error en aulas equivocadas, y el Administrador requiere un tablero de control en tiempo real distinto a la pantalla del docente.

## Decisión (`DEC-21`)

1. **Pizarra gradual del día para el Docente:**
   - Al entrar sin una sesión abierta, el docente ve un selector compacto filtrado por nivel/turno dividido en:
     - **Disponibles para iniciar ahora:** secciones del día pendientes de apertura (destacando primero la sección donde el docente figure como Tutor, si aplica).
     - **En curso por otro docente / Ya cerradas hoy (en gris, bloqueadas, nunca desaparecidas):** permanecen visibles indicando quién tiene abierta cada sección, su avance o si ya cerró, evitando la falsa impresión de que falta una sección en el padrón.
2. **Regla estricta «1 docente = máximo 1 lista abierta a la vez»:**
   - Un docente no puede abrir dos o más sesiones de aula simultáneamente.
   - Al iniciar una sección, **desaparece el selector de otras secciones** y el docente permanece enfocado únicamente en su sección activa hasta cerrarla o liberarla.
3. **Candado de confirmación antes de iniciar:**
   - Antes de pasar de `PLANNED` a `OPEN`, se presenta una confirmación clara con grado/sección, nivel/turno, cantidad de estudiantes y salón informativo (*«¿Confirmas que estás en esta sección?»*).
4. **Recuperación en dos niveles ante apertura en sección equivocada:**
   - Con QR el servidor rechaza inmediatamente carnets ajenos a la sección abierta (`WRONG_SECTION`).
   - **Liberación inmediata con 0 registros:** mientras la sesión abierta tenga **0 estudiantes confirmados**, el docente responsable puede pulsar **«Cancelar apertura (me equivoqué de sección)»**, devolviendo la sesión a `PLANNED` de forma atómica con registro en auditoría.
   - **Destrabe administrativo:** si ya hubo registros o el docente se quedó sin dispositivo/batería, el Administrador puede **Liberar o Tomar control** (`takeOverSession`) con motivo auditable.
5. **Separación total entre Vista Docente y Vista Administrador:**
   - **Docente (`TEACHER`):** menú lateral exclusivo de docente (sin `Estudiantes`, `Estructura escolar`, `Configuración` ni `Control de puerta`) y flujo enfocado en 1 sola aula a la vez.
   - **Administrador (`ADMIN`):** **Monitor en Tiempo Real de Aulas** con pulso global del colegio (secciones del día, tomándose ahora en vivo, sin iniciar, finalizadas), avance en tiempo real por sección y docente, inspección en vivo sin interrumpir, destrabe/toma de control, apertura de emergencia, reapertura auditada de listas cerradas e interruptor institucional de Aula (`DEC-20`).
