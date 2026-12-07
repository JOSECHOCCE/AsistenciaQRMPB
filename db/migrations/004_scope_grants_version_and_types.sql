-- Migración 004: Versionado, revocación inmediata y soporte de tipos de ámbito para scope_grants
-- Conforme a RF-IAM-03, T-IAM-03 y OpenAPI 3.1.1

ALTER TABLE app.scope_grants ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1;
ALTER TABLE app.scope_grants ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;

ALTER TABLE app.scope_grants DROP CONSTRAINT IF EXISTS chk_grant_scope_type;
ALTER TABLE app.scope_grants ADD CONSTRAINT chk_grant_scope_type 
    CHECK (scope_type IN ('SCHOOL', 'SECTION', 'GATE_SHIFT', 'GATE_POINT', 'SHIFT'));
