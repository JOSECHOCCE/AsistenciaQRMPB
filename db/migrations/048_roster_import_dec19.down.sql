DELETE FROM app.import_jobs WHERE kind = 'ROSTER';

DROP INDEX IF EXISTS app.idx_import_jobs_year;

ALTER TABLE app.import_rows
    DROP CONSTRAINT IF EXISTS chk_import_row_action,
    ADD CONSTRAINT chk_import_row_action
        CHECK (action IN ('CREATE', 'UPDATE', 'REJECT'));

ALTER TABLE app.import_jobs
    DROP COLUMN IF EXISTS section_totals,
    DROP COLUMN IF EXISTS diff_rows,
    DROP COLUMN IF EXISTS matched_rows,
    DROP COLUMN IF EXISTS column_mapping,
    DROP COLUMN IF EXISTS effective_date,
    DROP COLUMN IF EXISTS academic_year_id,
    DROP CONSTRAINT IF EXISTS chk_import_job_kind,
    ADD CONSTRAINT chk_import_job_kind
        CHECK (kind IN ('STUDENTS', 'ENROLLMENTS', 'GUARDIANS', 'ASSIGNMENTS', 'CALENDAR', 'PHOTOS'));
