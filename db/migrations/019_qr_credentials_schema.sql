-- Migración 019: Credenciales y Carnets QR Opacos
-- Conforme a RF-QR-01, ADR-05, docs/09 y docs/12

CREATE TABLE IF NOT EXISTS app.student_qr_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    pdf_artifact_path VARCHAR(500),
    pdf_checksum VARCHAR(64),
    issued_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    revocation_reason TEXT,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    revoked_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    CONSTRAINT chk_qr_credential_status CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED'))
);

-- Regla no negociable: Un único carnet/token QR activo simultáneo por estudiante
CREATE UNIQUE INDEX IF NOT EXISTS idx_student_single_active_cred 
    ON app.student_qr_credentials (school_id, student_id) 
    WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_student_qr_token_hash 
    ON app.student_qr_credentials (token_hash) 
    WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_student_qr_school_student 
    ON app.student_qr_credentials (school_id, student_id, status);

GRANT ALL PRIVILEGES ON app.student_qr_credentials TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.student_qr_credentials TO asistencia_app;
