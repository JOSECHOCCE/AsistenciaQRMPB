# ST-11 · Exportación de carnets para imprenta

Entrega local en `feature/fundacion-v3`, sin push. T-UX-11-I, extensión de emisión y descarga. Ruta inline, con mapa y verificación independientes.

Extensión de `T-UX-11-I` en `feature/fundacion-v3` (`7e1df2f` de partida).
Unidad única local con Vitest focalizado de credenciales y chequeo de tipos. Entrega por unidad, `exception-ok` para el diff local sin PR.

## Specs

- **S4:** «al momento de emitir carnets no te parece que ddeberia ahaber por filtros». El diálogo filtra por nivel y grado antes de elegir la sección del año activo en la pantalla.
- **S5:** «en administración cualquier coniguracion no deberia tener ningun motivo que poner». En generación de carnets y cambios ordinarios de configuración se evita el texto manual y se registra el evento administrativo con su actor. La reemisión conserva la elección explícita y el aviso del efecto en los carnets vigentes.
- **S6:** «los pdfs que se descarguen deben de descargarse con el nombre del aula». Los PDF de lote identifican la sección académica, tanto en A4 como para imprenta.
- **S7:** «implementa todos esos cambios». El resultado llega en el mismo diálogo, con A4 e imprenta accesibles y sin bajar en el padrón. El historial está junto al botón de emisión.
- **S8:** «una opción pasima para generar en bloque de todo el colegio y turno». Vista previa por sección, turno o colegio con conteo de grupos y estudiantes. Solo faltantes por defecto. Si hay un fallo parcial, se muestra y se pueden recuperar los lotes ya listos.
- **S9:** «dos carpetas primaria secundari cada uno con grados dentro de cada grado carpetas de secciones». ZIP privado en el formato elegido, con un PDF por aula y rutas nivel/grado/sección. En modo faltantes se incluyen los grupos con emisión.

1. **S1.** «recien estamos en pruebas por eso integralo». Integrar «Descargar para imprenta» junto a la descarga del lote. Un PDF por sección y una página CR‑80 horizontal de 85,60 × 53,98 mm por estudiante.
2. **S2.** Propuesta aceptada «Los nombres largos deben salir completos y cada página debe llevar el QR vigente». Incluir credenciales ya emitidas, leer sus artefactos privados verificados y respetar las reposiciones posteriores. Un lote incompleto debe indicar qué corregir antes de imprimir.
3. **S3.** Propuesta aceptada «Hoy el sistema arma el lote en A4, con 8 carnets por hoja». Continuar ofreciendo esa descarga. La descarga para imprenta conserva el acceso de Dirección y registra la descarga exitosa.

## Tasks

- [x] T-UX-11-I (extensión) · S1–S3 · Implementación inline e inspección independiente PASS · `4537228`.
- [x] T-UX-11-I (ajuste local) · S4–S6 · Implementación inline, 20 casos enfocados, tipado y verificación independiente PASS. Pendiente revisión visual del propietario en localhost.
- [x] T-UX-11-I (emisión por alcance) · S7–S9 · Backend delegado y diálogo inline, con verificación independiente y entrega local sin push. Pendiente recorrido visual del propietario.

## Log

- **Emisión por alcance 2026-12-04.** «implementa todos esos cambios». Vista previa autenticada de sección, turno o colegio. Emisión secuencial por aula con claves de idempotencia conservadas durante el reintento; los archivos de aulas completadas se ofrecen en el mismo diálogo. Historial junto a Emitir carnets, filtrable por sección; las 20 entradas más recientes se rotulan como tales. ZIP privado A4 o PVC con una entrada por aula y jerarquía de nivel, grado y sección. La revisión independiente detectó que 81 secciones excedían el máximo por archivo; se incorporaron partes numeradas a partir del límite del servidor y la descarga individual. RED observado, 20 casos enfocados GREEN, tipado, sintaxis y recheck independiente PASS; PostgreSQL local en solo lectura comparó 6 secciones/60 estudiantes con la suma de turnos y el filtro de faltantes. El endpoint nuevo en localhost devuelve 401 sin sesión. No se ejecutaron pruebas de frontend ni se publicó. La emisión de alumnos dentro de cada aula conserva el límite transaccional previo, de modo que una interrupción antes de persistir el lote de esa aula puede dejar credenciales emitidas sin su PDF consolidado. Risk: items 2 and 4.

- **Ajuste local 2026-12-04.** «vamos hacer primero cmabios localmente no pushees». Filtros de nivel, grado y sección en el diálogo de emisión. Se conserva la elección explícita de reemisión y el servidor registra su motivo automático. Configuración institucional, año y estructura aceptan cambios ordinarios sin motivo escrito y con auditoría. Ambos lotes PDF llevan año, nivel y grupo; si falta código del grado se toma su nombre. RED observado en el contrato y los nombres de archivo. GREEN 20 casos HTTP/DTO, tipado, sintaxis, recheck independiente y prueba SQL local con código nulo, vacío y presente. HTTP 200 en localhost. Sin push ni verificación visual automatizada. Risk: item 2 (motivo opcional con autorización y auditoría conservadas).

- L1 · «recien estamos en pruebas por eso integralo».
- El mapeo de la unidad confirmó que el carnet individual antiguo permite reutilizar los módulos vectoriales verificados sin manipular el token. El lote conserva su membresía y elige la credencial activa para cada miembro al descargar. El presupuesto prevé una unidad local de unas 400 líneas, incluida verificación y documentación.
- RED: las dos pruebas nuevas recibieron HTTP 422 para `format=pvc` antes de la integración.
- GREEN: `tests/unit/credential-http.test.ts` pasó 8 pruebas (dos nuevas y seis regresiones). Pasaron `tsc --noEmit --incremental false`, la sintaxis del script de credenciales y `git diff --check`.
- Verificación independiente PASS en S1–S3. Un escenario sintético en temporal confirmó PDF individual y A4 idénticos a `7e1df2f`, exportación CR-80 a partir de PDFs de esa versión, bloqueo de lecturas ajenas o con checksum incorrecto y archivos de origen intactos.
- La prueba física en PVC queda pendiente dentro de la simulación. El generador comparte la tipografía Latin-1 de los PDFs existentes.
