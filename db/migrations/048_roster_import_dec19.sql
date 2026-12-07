-- Migración 048: Importación de padrón integrado por año y sección (DEC-19 / T-STU-04 y T-STU-05)

ALTER TABLE app.import_jobs
    DROP CONSTRAINT IF EXISTS chk_import_job_kind,
    ADD CONSTRAINT chk_import_job_kind
        CHECK (kind IN ('ROSTER', 'STUDENTS', 'ENROLLMENTS', 'GUARDIANS', 'ASSIGNMENTS', 'CALENDAR', 'PHOTOS'));

ALTER TABLE app.import_jobs
    ADD COLUMN IF NOT EXISTS academic_year_id UUID REFERENCES app.academic_years(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS effective_date DATE,
    ADD COLUMN IF NOT EXISTS column_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS matched_rows INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS diff_rows INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS section_totals JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE app.import_rows
    DROP CONSTRAINT IF EXISTS chk_import_row_action,
    ADD CONSTRAINT chk_import_row_action
        CHECK (action IN ('CREATE', 'MATCH', 'DIFF', 'UPDATE', 'REJECT'));

CREATE INDEX IF NOT EXISTS idx_import_jobs_year
    ON app.import_jobs (school_id, academic_year_id, created_at DESC);
