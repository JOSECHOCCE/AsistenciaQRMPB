-- Migración 017: Apoderados y Vínculos Familiares Verificados
-- Conforme a RF-FAM-01, T-FAM-01, docs/03, docs/09 y docs/12

CREATE TABLE IF NOT EXISTS app.guardians (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    account_id UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    given_names VARCHAR(100) NOT NULL,
    family_names VARCHAR(100) NOT NULL,
    document_type VARCHAR(20) NOT NULL DEFAULT 'DNI',
    document_number VARCHAR(30),
    phone VARCHAR(30),
    email VARCHAR(255),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    CONSTRAINT chk_guardian_status CHECK (status IN ('ACTIVE', 'INACTIVE'))
);

CREATE TABLE IF NOT EXISTS app.guardian_student_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    guardian_id UUID NOT NULL REFERENCES app.guardians(id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    relationship VARCHAR(50) NOT NULL DEFAULT 'LEGAL_GUARDIAN',
    is_primary_contact BOOLEAN NOT NULL DEFAULT FALSE,
    valid_from DATE NOT NULL,
    valid_to DATE,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    revocation_reason TEXT,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    revoked_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    CONSTRAINT chk_guardian_link_dates CHECK (valid_to IS NULL OR valid_from <= valid_to),
    CONSTRAINT chk_guardian_link_status CHECK (status IN ('ACTIVE', 'REVOKED'))
);

CREATE INDEX IF NOT EXISTS idx_guardians_school_email ON app.guardians (school_id, email);
CREATE INDEX IF NOT EXISTS idx_guardians_school_doc ON app.guardians (school_id, document_type, document_number);
CREATE INDEX IF NOT EXISTS idx_guardian_links_guardian ON app.guardian_student_links (school_id, guardian_id, status);
CREATE INDEX IF NOT EXISTS idx_guardian_links_student ON app.guardian_student_links (school_id, student_id, status);

GRANT ALL PRIVILEGES ON app.guardians TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.guardian_student_links TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.guardians TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.guardian_student_links TO asistencia_app;
