# Volantes familiares por lote
T-UX-10-I, feature/fundacion-v3. One local work unit.
Runner: focused Families PostgreSQL and HTTP checks, PDF structure, typecheck and JavaScript syntax.

## Specs
S1. «que sse descargue por lotes confiltros de grados, etc, listo para descargar asi como en estudiantes pero ahora en pdf». The approved proposal displays the configured year and filters by level, grade, section and activation status. Review the actual ordered students and page count before issuing.
S2. «cada qr de padre en unna hoja  aparte del qr deberia decir qr del estudiante  tal». Export one A4 page per included student with the student's full name, code, grade and section, the year, activation QR and manual code, instructions and expiry.
S3. Approved proposal: «volver a descargar el mismo PDF conservando sus códigos». Provide the original PDF from the batch history and after a retry. Protect the downloadable artifact by the existing school administrator and second factor requirements. Save the PDF encrypted in the issuance transaction.
S4. «aca tambien deberia havaer filtro y tambien para descarhar como hicimos por lotes en colegio turnos». Filter the directory and batch review by shift, level, grade and section. Download a selected section as PDF or a broader selection as a ZIP with one PDF per section, grouped by level and grade. Keep original files available from the batch history.

## Tasks
- [x] T1 · S1–S3 · Inline after the odd-explorer map, independent verify passed. Commit `98b4b5f`.
- [x] T-UX-10-I extension · S4 · Local implementation, focused API and PostgreSQL checks passed, independent structural verification passed.

## Log
L1. «tambien al vinclar padres que sse descargue por lotes confiltros de grados, etc, listo para descargar asi como en estudiantes pero ahora en pdf, cada qr de padre en unna hoja  aparte del qr deberia decir qr del estudiante  tal, escucho tus propuestas».
L2. «implementalo de los padres adelante r». Approval to integrate the proposed filters, review, A4 layout and re-download.
L3. Baseline 3071d31. The previous implementation exported six flyers per sheet and returned only masked metadata on idempotent replay. The read-only map identified the shared annual query and current issuance transaction. Use a dedicated encrypted artifact table to keep family codes outside the generic report download paths. Existing family links and one-time code lifecycle remain institutional.
L4. Delivery strategy: one coherent local change, no PR requested. The full scope includes preview, artifact storage and the PDF, and may exceed the 400-line planning heuristic.
L5. RED reproduced the one-sheet output for two pupils and missing review and re-download. In isolated PostgreSQL 55439, migration 055 and the two affected backend modules passed 24/24. Typecheck and JavaScript syntax passed. The two PDF cases passed again after fitting long text. A separate synthetic proof yielded 810 A4 pages in a 1.55 MB PDF. Poppler and PDF text geometry verified the two-page sample with one code per page, full name and no text outside margins.
L6. Independent odd-verify S1–S3 PASS. The parent reran the probe for artifact integrity, expiry and unchanged codes and stopped QA 55439. Local migration 055 applied. Workspace plus six generated assets and the new Families module returned 200. The local 2027 preview returned 810 pupils in 40 sections and 20 pages for Secondary 5B. No test flyers issued in the simulation database. Native review is globally disabled. Risk items 1, 2 and 4 verified.
L7. Local work unit committed as `98b4b5f`. Continue the family activation simulation by generating the first reviewed lot and using an individual sheet for the parent account.
L8. «aca tambien deberia havaer filtro y tambien para descarhar como hicimos por lotes en colegio turnos como hicimos ahora para corregir con estudiantes de cartent». Extended the existing reviewed selection and encrypted batch transaction to ZIP. Kept prior PDFs and their URLs compatible. HTTP 11 passed, isolated PostgreSQL 3 passed, typecheck and JavaScript syntax passed. No browser review or push.
