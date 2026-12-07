-- Migración 018: Verificación de Contactos y Asistencia Familiar
-- Conforme a RF-FAM-02, T-FAM-02, docs/03, docs/09 y docs/12

CREATE TABLE IF NOT EXISTS app.guardian_contact_verifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    guardian_id UUID NOT NULL REFERENCES app.guardians(id) ON DELETE CASCADE,
    contact_type VARCHAR(20) NOT NULL,
    new_value VARCHAR(255) NOT NULL,
    verification_code VARCHAR(32) NOT NULL,
    verification_token_hash VARCHAR(64) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    assisted_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    assistance_reason TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_contact_type CHECK (contact_type IN ('PHONE', 'EMAIL')),
    CONSTRAINT chk_verification_status CHECK (status IN ('PENDING', 'VERIFIED', 'EXPIRED', 'CANCELLED'))
);

CREATE INDEX IF NOT EXISTS idx_contact_verifications_guardian 
    ON app.guardian_contact_verifications (school_id, guardian_id, status);

GRANT ALL PRIVILEGES ON app.guardian_contact_verifications TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.guardian_contact_verifications TO asistencia_app;
