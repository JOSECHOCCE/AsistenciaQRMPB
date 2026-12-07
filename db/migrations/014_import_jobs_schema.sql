-- Migración 014: Procesamiento de importación masiva y preview
-- Conforme a RF-STU-04, T-STU-04, docs/09 y docs/12

CREATE TABLE IF NOT EXISTS app.import_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    kind VARCHAR(50) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    file_fingerprint VARCHAR(64) NOT NULL,
    total_rows INT NOT NULL DEFAULT 0,
    created_rows INT NOT NULL DEFAULT 0,
    updated_rows INT NOT NULL DEFAULT 0,
    rejected_rows INT NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'PREVIEWED',
    created_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    committed_at TIMESTAMPTZ,
    CONSTRAINT chk_import_job_status CHECK (status IN ('PREVIEWED', 'COMMITTED', 'CANCELLED')),
    CONSTRAINT chk_import_job_kind CHECK (kind IN ('STUDENTS', 'ENROLLMENTS', 'GUARDIANS', 'ASSIGNMENTS', 'CALENDAR', 'PHOTOS'))
);

CREATE TABLE IF NOT EXISTS app.import_rows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id UUID NOT NULL REFERENCES app.import_jobs(id) ON DELETE CASCADE,
    row_index INT NOT NULL,
    row_key VARCHAR(100) NOT NULL,
    raw_data JSONB NOT NULL,
    action VARCHAR(20) NOT NULL,
    validation_error TEXT,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    CONSTRAINT chk_import_row_action CHECK (action IN ('CREATE', 'UPDATE', 'REJECT')),
    CONSTRAINT uq_import_job_row UNIQUE (job_id, row_index)
);

CREATE INDEX IF NOT EXISTS idx_import_jobs_school ON app.import_jobs (school_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_import_rows_job ON app.import_rows (job_id, action);

GRANT ALL PRIVILEGES ON app.import_jobs TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.import_rows TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.import_jobs TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.import_rows TO asistencia_app;
