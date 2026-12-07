# Familias: padrón anual independiente
Task T-UX-10-I correction; branch feature/fundacion-v3. Delivery: one local work unit; no remote publication.
Runner: focused family PostgreSQL integration, backend HTTP regression if affected, typecheck; no frontend tests or browser inspection.

## Specs
S1. «aca se esta mexxclando padrin anterior con lo del 2027 deben ser independientes». Directory students, sections, links and guardian coverage must belong to the configured annual roster. Flyer batches and individual selection, manual links and family import must use the same annual eligibility; no historical-year fallback. Preserve existing student identities and family relationships in storage. Use the existing annual-administration convention: current configured year first, preparation fallback, dates within that year.
S2. «que es eso de 36 celulares istos? eliminalo». Remove the phone-readiness indicator and references to future Phase 2 notices from this screen; retain contact phone data and principal-contact functionality.

## Tasks
- T1 (S1, S2) — DONE, inline implementation after read-only odd-explorer map. RED/GREEN, typecheck, syntax and independent verify PASS. Work-unit commit 4519f12. Risk items 2/3: family data scoping and shared directory/onboarding eligibility. Forecast about 300 authored lines; source/test delta 228 lines.

## Log
L1. User request: «aca se esta mexxclando padrin anterior con lo del 2027 deben ser independientes, que es eso de 36 celulares istos? eliminalo».
L2. Root cause: directory and flyer queries prioritize one academic year but retain school-wide students through LEFT JOIN; guardians/links and import/manual choices also remain school-wide. Map completed by odd-explorer using the installed native transport. Parent owns source writes. Underlying family identity is institutional and is not deleted or duplicated by the correction.
L3. Existing UI phone indicator counts nonempty guardian phone fields, not connected phones or scans. No new configuration, migration, notification feature or frontend test is required.
L4. RED observed: all five annual-isolation cases failed against original service in isolated PostgreSQL 55439. GREEN: focused family module passed 15/15 (5 new, 10 regressions). First typecheck found one missing typed fixture default; supplied `isPrimaryContact: true` and rechecking. Read-only main-database public service probe returns Año 2027, 810 students, 40 sections, zero historical codes, zero current-year links/guardians; no stored application records changed. The guardian identity matching used by import remains institutional.
L5. Final typecheck, JS syntax and scoped diff checks PASS. Only the adjusted manual-link fixture was rerun (1 PASS); no broad repeat. Independent odd-verify S1/S2 PASS, with a distinct no-year fixture proving empty output, explicit flyer/manual rejection without data changes, and preservation of student identity. Baseline reproduced the institutional fallback. Parent spot-check reran the exact probe successfully. QA cluster 55439 stopped. Native review remains globally disabled; no frontend tests or browser inspection.
L6. Work unit committed locally as 4519f12 on feature/fundacion-v3; no push or publication. Continue the owner's family-activation simulation with a current-year student and a newly issued family flyer.
