# Rediseño Editorial Institucional de `/workspace` (4 Roles)
Rama: `feature/fundacion-v3` · Alcance: Sistema de diseño unificado + cascarón y 4 roles (`ADMIN`, `CONTROL_STAFF`, `TEACHER`, `GUARDIAN`).
Base normativa: `public/landing/index.html`, `design/frontend-decisions.md`, `PRODUCT.md`, `AGENTS.md`.

## Specs
- **S1 — Rediseño integral elevando la identidad institucional:** Mantener la paleta y tipografía aprobadas de la landing y `ST-01` (Borgoña `#7A243A` / `#4E1525`, Marfil `#FFF7F1`, Durazno `#E8B49A`, Tinta `#2C2320`, `Fraunces` + `Inter`), eliminando la apariencia CRUD plana y unificando las 14 hojas CSS bajo un sistema de diseño coherente (`DESIGN.md` + `public/workspace/design_system.css`).
- **S2 — Tono Editorial Institucional Moderno (Modo Operativo):** Superficies limpias sin cajas anidadas ni recuadros redundantes, jerarquía tipográfica nítida (`Fraunces` en titulares/cifras clave + `Inter` con `tabular-nums` en controles y datos), elevación declarada una sola vez, estados semánticos claros y transiciones sobrias (`150–220ms`).
- **S3 — Datos reales poblados para diseño sobre vistas vivas:** Poblar `I.E.P. María Parado de Bellido` con los Excels sintéticos (`01_alumnos_colegio_2026.xlsx`, `02_familias_colegio_2026.xlsx`) y `npm run sim:history` (marzo → ayer, dejando hoy libre) antes/junto a la entrega para validar con datos reales en los 4 roles.
- **S4 — Rol Administrador (`ADMIN`):** Reemplazar el inicio pasivo por un tablero institucional útil alimentado con datos reales de la API existente + unificar visualmente Estudiantes (Listado, Padrón, Importación, Carnets, Familias), Estructura escolar, Horarios, Personal y Supervisión/Reportes.
- **S5 — Rol Control de Puerta (`CONTROL_STAFF`):** Rediseñar la vista de Puerta como cabina de escaneo y verificación fotográfica de alta precisión, sin ruido administrativo superior y con foco inmediato en visor, ficha congelada y estado de turno.
- **S6 — Rol Docente (`TEACHER`):** Rediseñar Aula como cuaderno de aula táctil y escaneable por sección, con conteo vivo claro (`Presentes`, `Tardanzas`, `Faltas`, `Pendientes`), distinción inequívoca de sesión pendiente vs ausencia y fluidez en móvil y laptop.
- **S7 — Rol Apoderado (`GUARDIAN`):** Rediseñar Portal familiar con calidez editorial, lectura serena de Puerta vs Aula de hoy, calendario mensual visual, historial limpio y ficha de datos vinculados sin estética de backoffice.
- **S8 — Integridad sin regresiones:** Preservar contratos HTTP, IDs/atributos funcionales, permisos gobernados por servidor, cero PII real de menores, cero pruebas de frontend ni apertura automática del navegador.

## Tasks
- [x] **T1** · `S1, S2, S3, S8` · Direct inline · Poblar dataset sintético (`sim:history`), crear `DESIGN.md` + `public/workspace/design_system.css`, y rediseñar cascarón global (`index.html`, `workspace.css`, `workspace.js`). · Commit: `f1aa2dc`
- [x] **T2** · `S1, S2, S4, S8` · Direct inline · Rediseñar Rol Administrador: Tablero Institucional real en `Mi espacio` + unificación visual de módulos Admin (`students`, `roster`, `imports`, `credentials`, `families`, `structure`, `calendar`, `staff`, `supervision`). · Commit: `da5b6e6`
- [x] **T3** · `S1, S2, S5, S8` · Direct inline · Rediseñar Rol Control de Puerta (`gate_polish.css`) como cabina de escaneo y verificación fotográfica. · Commit: `952af2d`
- [x] **T4** · `S1, S2, S6, S8` · Direct inline · Rediseñar Rol Docente (`classroom_polish.css`) como cuaderno de aula táctil y escaneable. · Commit: `4f7c7ff`
- [x] **T5** · `S1, S2, S7, S8` · Direct inline · Rediseñar Rol Apoderado (`portal_polish.css`) como portal familiar editorial sereno y claro. · Commit: `5b007dc`

## Log
- **L1:** «vamos amejorar el frontend, de todos los roles ya que no me gustan son muy gneericos estas de acuerdo»
- **L2:** Decisiones confirmadas por el propietario (2026-11-26):
  - A1: Rediseño integral elevando la identidad institucional (mantiene borgoña, marfil, durazno y Fraunces/Inter de la landing y ST-01, rehaciendo por completo el diseño interno).
  - A2: Editorial institucional moderno (cálido, limpio y preciso: superficies sutiles sin cajas anidadas, tipografía Fraunces en titulares/cifras y precisión tipo producto SaaS premium).
  - A3: Diseñar con datos reales poblados y avanzar en orden: Sistema base + Cascarón → Administrador → Control de Puerta → Docente → Portal Familiar.
