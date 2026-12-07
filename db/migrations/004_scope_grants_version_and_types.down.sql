-- Rollback de migración 004
ALTER TABLE app.scope_grants DROP CONSTRAINT IF EXISTS chk_grant_scope_type;
ALTER TABLE app.scope_grants ADD CONSTRAINT chk_grant_scope_type 
    CHECK (scope_type IN ('SCHOOL', 'SECTION', 'GATE_SHIFT'));
ALTER TABLE app.scope_grants DROP COLUMN IF EXISTS version;
