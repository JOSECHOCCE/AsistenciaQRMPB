# Staff invitations by email
Branch: feature/fundacion-v3. Delivery: ask-on-risk. Verification: focused Vitest HTTP and PostgreSQL/SMTP checks.
Related work: T-UX-08-I (staff invitations), T-UX-02-I (identity mail) and T-OPS-10 (pilot operation). Forecast: under 400 authored lines.

## Specs
1. S1 — «pero localmente corrigelo, para luego pushearlo y cd y ci para que se actualice, el sistema». Staff activation links use the configured HTTPS application origin in the deployed environment. A trusted local origin still works in development.
2. S2 — «eso de copiar y pegar por whatsapp es lento debe ser uno valido, como enviar invitavión por gmil y que redireciones o es de pagoe so? escucho sugerencias». Sending is opt-in on deployments, uses the existing identity SMTP worker and delivers the same single-use link to the invited staff member. Verify with synthetic data.
3. S3 — «YA ESTA CREADO HAS LO TUYO L». Set up Brevo Free for the existing domain. Confirm the actual delivery requirements before enabling live mail.

## Tasks
- T1 — S1. Inline. Correct and test the canonical activation origin.
- T2 — S2. Inline. Extend the asynchronous SMTP delivery and verify its transaction and lifecycle.
- T3 — S3. Inline. Configure and verify the sender and deployment prerequisites.

## Log
- L1 — «YA ESTA CREADO HAS LO TUYO L»
- Brevo provided four DNS verification records. Cloudflare accepted four additive writes for the pilot domain. Brevo's first read after publishing still showed a DNS mismatch. The Brevo dashboard also requests phone verification before the first send.
- Later Brevo validation confirmed the domain and listed the institutional invitation sender as verified. SMTP keys, worker configuration in OCI and live email delivery are pending.
- T1 reproduced the internal URL in the HTTP handler, then passed the public HTTPS origin, local fallback, and invalid configuration checks.
- T2 passed the 3 PostgreSQL and loopback SMTP scenarios for encrypted queueing, retry, acceptance, rollback and revocation. The 11 existing recovery delivery and queue regressions also passed. Type checking and 18 focused unit tests passed. The local synthetic database was stopped and removed.
- Independent source verification found no security blockers for S1 and S2. Clarified the 24-hour recovery and 72-hour staff invitation lifetimes. The independent scratch runtime probe could not run because Vite could not load files from the managed temporary path. S3 remains pending until SMTP and live delivery are verified.
- The pilot release candidate is isolated on local branch `codex/staff-invitation-email` under `.private-storage/release-piloto-ci-cd-candidate`, based on published `ec63fd5`. It includes the invitation patch, the identity mail worker in the image, an opt-in Compose overlay and a case in the updater smoke test. Eighteen focused tests, TypeScript and Compose service parsing passed. The Docker daemon was unavailable for the container smoke test.
- No commits were published. Oracle Console requested Windows Hello verification. The SMTP key was not created because the storage destination was unavailable, and OCI remains unchanged. Clarify the user's latest push instruction before any publication. The automatic migration guard remains in place.
