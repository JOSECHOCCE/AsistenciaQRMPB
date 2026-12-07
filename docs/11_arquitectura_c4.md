# 11. Arquitectura C4 y límites de módulos

## 1. Base técnica DT

Monolito modular TypeScript; Next.js/React para web y handlers HTTP; PostgreSQL relacional; ejecución estándar Node/contenedor. Supabase Auth/Storage/Postgres como proveedores iniciales candidatos, encapsulados por puertos. Versiones soportadas, lockfile y elegibilidad de hosting se fijan en tareas de fundación; no afirmar que un plan gratuito garantiza producción indefinida. [ADRs](adr/00_indice.md) justifican estas decisiones.

Separar `domain` (reglas puras), `application` (casos de uso), `infrastructure` (SQL/proveedores) y `presentation` (HTTP/UI). El frontend no decide permisos, horarios, cierre ni conteos. No utilizar microservicios, broker externo o event sourcing como requisito inicial; eventos auditan cambios junto al estado actual.

## 2. C1 — contexto

```mermaid
flowchart TD
  A[Administrador] --> S[Sistema de asistencia escolar]
  D[Docente y tutor de sección] --> S
  C[Personal de control] --> S
  F[Apoderado] --> S
  E[Estudiante con carnet] --> C
  E --> D
  S --> I[Servicio de identidad y correo de acceso]
```

Límite: sistema institucional único; estudiante presenta carnet, no usa cuenta. Correo de identidad no es servicio de notificaciones de asistencia. Fase 2 añade proveedor de comunicación; Ebbiner no aparece.

## 3. C2 — contenedores lógicos

```mermaid
flowchart TD
  B[Web responsive en navegador] -->|HTTPS autenticado| API[Aplicación Node y API]
  API -->|Transacción SQL| DB[(PostgreSQL privado)]
  API --> AUTH[Proveedor de identidad]
  API --> OBJ[Objetos privados]
  W[Worker y tareas programadas] --> DB
  W --> OBJ
  W --> EMAIL[Correo de acceso]
```

La aplicación y el worker pueden desplegarse desde el mismo código con procesos separados. Scheduler elegido debe poder ejecutar cierre por turno, detección de sesiones pendientes, exportación y respaldo sin navegador. Worker serverless, si se adopta, ejecuta lotes acotados y checkpoints; no continúa informalmente después de responder. El worker de eventos de asistencia de fase 1 actualiza proyecciones/incidencias; no llama a canales externos de asistencia.

## 4. C3 — componentes del backend

```mermaid
flowchart TD
  H[Handlers y contratos] --> Z[Autorización por ámbito]
  Z --> G[Casos de uso de puerta]
  Z --> C[Casos de uso de aula]
  Z --> Q[Consultas familiares y supervisión]
  G --> U[Unidad de trabajo y repositorios]
  C --> U
  Q --> R[Proyecciones autorizadas]
  U --> DB[(PostgreSQL)]
  R --> DB
  U --> E[Auditoría y outbox]
```

Módulos propietarios: identity-access; school-structure; students-enrollment; guardians; credentials; gate; classroom; corrections; supervision; reporting; operations. `classroom` no escribe tablas gate ni viceversa. `corrections` invoca el servicio del contexto afectado dentro de una unidad de trabajo; no bypass directo arbitrario. `supervision` compara lecturas y produce casos, no asistencias.

## 5. Dependencias permitidas

Dominio no importa Next, Supabase ni SQL. Aplicación define puertos y usa dominio. Infraestructura implementa puertos. Composición server inyecta implementaciones. Identidad externa se mapea a UUID interno. La UI obtiene DTO mínimos, no modelos SQL completos. El módulo de notificaciones fase 2 consumirá contratos de eventos versionados sin alterar el commit de asistencia.

Estructura prevista: `src/app`, `src/modules/<modulo>/{domain,application,infrastructure}`, `src/server`, `src/ui`, `db/migrations`, `tests/{unit,integration,contract,e2e,load}`, `design`, más documentación y backlog. Los archivos de este paquete se copian a raíz del repositorio; no implican que esas carpetas de código ya existan.

## 6. Seguridad de acceso a PostgreSQL

Base elegida: todas las operaciones de negocio pasan por API; esquema de negocio privado no expuesto por Data API. Revocar grants `anon`/`authenticated` a tablas de negocio. Rol SQL dedicado del backend con mínimos privilegios, sin superusuario ni BYPASSRLS; auditoría append-only. Aplicar RLS defensiva por colegio cuando corresponda y filtros de objeto en repositorios/casos de uso; demostrar ambos. Identidad/Storage usan APIs del proveedor con permisos mínimos.

No afirmar que una policy de Supabase protege una consulta con service_role: esa credencial puede omitir RLS. Si se utiliza para operaciones administrativas del proveedor, aislarla y no dar acceso directo de cliente. Cualquier desviación hacia Data API/RPC exige ADR, grants/RLS explícitos y prueba de transacción equivalente; prohibido dividir un commit atómico en varios fetch independientes.

## 7. Rendimiento y crecimiento

Cinco operadores de puerta es hipótesis técnica inicial, no nuevo acuerdo sobre personal disponible. Debe agregarse concurrencia de docentes: perfil inicial 40 sesiones de aula activas, hasta 20 confirmaciones/s de ráfaga y 100 consultas familiares concurrentes; medir y ajustar al número real de secciones. Datos: 800 estudiantes, un año completo con 200 días sintéticos, dos controles (~320 000 resultados potenciales) más eventos/índices. No guardar video.

Indexar consultas por colegio/fecha/sección/estudiante; paginar, miniaturas, pool de conexiones y jobs para exportaciones. No confundir volumen de alumnos con solicitudes por segundo. La integración final mide el dispositivo/cámara además de la API.
