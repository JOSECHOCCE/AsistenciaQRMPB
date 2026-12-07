# ST-06 · Padrón anual como entrada de Estudiantes

Extensión de `T-UX-06-I` sobre `feature/fundacion-v3` (`4537228`).
Unidad local con verificación de backend focalizada y `typecheck`. Ello incluye la integración de ST-07 con el padrón. Entrega local, `exception-ok`.

## Specs

1. **S1.** «adelante integralo». Quitar «Listado y fichas» como pestaña de Estudiantes y abrir «Padrón anual» por defecto en el año lectivo vigente.
2. **S2.** «En el padrón dejaría la búsqueda por nombre, código o DNI y el botón Agregar estudiante». Dar acceso a la ficha desde la fila, en modal centrado con fondo desenfocado, con edición, fotografía y baja. Conservar el acceso mediante el buscador global a las fichas del colegio, incluidas las que todavía no tienen matrícula anual.
3. **S3.** «al terminar una importación, mostraría el año recién cargado». Conservar el resultado y su informe. «Ver padrón actualizado» lleva al año que se importó, aunque todavía no sea el vigente.

## Tasks

- [x] T-UX-06-I (extensión) · S1–S3 · Implementación inline e inspección independiente PASS · `aa467e3`.

## Log

- L1 · «adelante integralo».
- El directorio por defecto cuenta los 50 elementos de la primera página. El padrón muestra el total por año y ya tiene paginación. El calendario del colegio permite distinguir un año vigente de uno futuro abierto. La confirmación de la importación mantiene el informe en el paso final antes de navegar al padrón del año cargado.
- RED: las dos pruebas nuevas fallaron por ausencia del criterio de DNI exacto y de la disponibilidad de foto en el detalle individual.
- GREEN: `tests/unit/student-service.test.ts` y `tests/unit/student-http.test.ts` pasaron 11 casos (2 nuevos y 9 regresiones). Pasaron también `tsc --noEmit --incremental false`, sintaxis de `roster.js`/`imports.js` y `git diff --check`.
- Verificación independiente de S1–S3 por código: PASS. Confirmó el alcance de Dirección en el colegio, la ficha exacta por ID y la conservación del informe y año importado. Se corrigió el cierre al cancelar el formulario de alta y se repitió el chequeo de tipos para ese cambio. Se conserva el acceso general a fichas sin matrícula por el buscador global.
