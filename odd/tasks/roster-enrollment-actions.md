# Annual roster enrollment actions
ST-06 follow-up. Local integration on the current branch, no push.
Verification uses focused student HTTP and PostgreSQL enrollment checks.

## Specs
S1. «SOLO ESO NO CMANIAR EL RESTO DE LA PNATALL» and «quita importar padron si ya hat arrba para importar». Display add and transfer in the roster action row with the post-import note. The existing Import Excel tab is the main import entry. Preserve the roster, filters, tabs, and surrounding layout.
S2. «agrega turno cuando creas nuevo estudiante». The add dialog creates a new identity. Choose shift, grade and section, with an effective date that defaults to the school day within the selected year.
S3. «CAMBIAR DE SECCIÓN BUSCADOR CON FLITROS CAMBIAR A, AQUI SI ACLARAR QUE SERA DEPUES DE IMPORTAR EL PADRON». Search by identity and shift, grade, and current section. Review the destination and date before saving a transfer with existing attendance intact.

## Tasks
- [x] T-UX-06-I follow-up · S1–S3 · Implemented locally and independently verified. No push.

## Log
L1. «ADELANTE». Approval to integrate only the annual roster actions and the two related dialogs shown in Figma 435:122.
L2. The existing student dialog handles new or existing student identities. Transfers reuse the enrollment history service and preserve fixed attendance. The new write paths require an imported roster and share the school structure lock with imports and attendance snapshot creation.
L3. RED: the targeted HTTP test found no enrollment handler. GREEN: seven focused HTTP cases and four isolated PostgreSQL cases passed. The new PostgreSQL case passed again after full-name lookup and shared locking were added. Typecheck, JS syntax, and local asset/unauthenticated route checks passed. Independent inspection and the lock follow-up passed. No browser or manual UI check, no commit or push.
L4. «ya terminaste quita importar padron si ya hat arrba para importar, y la norta orfanizala bien». Removed the duplicate import button in the integrated roster. The note and action group share a wrapping row. The add dialog now registers new students by shift; the new synthetic roster test confirmed availability in the annual roster, card roster, family directory, and later Gate and Classroom lists.
