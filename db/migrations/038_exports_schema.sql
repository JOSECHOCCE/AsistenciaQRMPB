-- Migración 038: Exportaciones y constancias del sistema (app.exports)
-- Conforme a RF-POR-04, RF-REP-03, T-POR-04, docs/07 y docs/14

CREATE TABLE IF NOT EXISTS app.exports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    actor_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    student_id UUID REFERENCES app.students(id) ON DELETE CASCADE,
    export_type VARCHAR(50) NOT NULL DEFAULT 'FAMILY_CERTIFICATE',
    format VARCHAR(10) NOT NULL DEFAULT 'CSV',
    status VARCHAR(20) NOT NULL DEFAULT 'READY',
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    file_content TEXT NOT NULL,
    download_token VARCHAR(255) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_export_format CHECK (format IN ('PDF', 'CSV')),
    CONSTRAINT chk_export_status CHECK (status IN ('PENDING', 'READY', 'FAILED', 'EXPIRED'))
);

CREATE INDEX IF NOT EXISTS idx_exports_lookup ON app.exports (school_id, actor_id, download_token);
CREATE INDEX IF NOT EXISTS idx_exports_student ON app.exports (school_id, student_id);

GRANT ALL PRIVILEGES ON app.exports TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.exports TO asistencia_app;
