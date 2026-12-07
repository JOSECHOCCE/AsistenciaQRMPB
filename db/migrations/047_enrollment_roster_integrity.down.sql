DROP TRIGGER IF EXISTS trg_enrollments_no_overlap ON app.enrollments;
DROP FUNCTION IF EXISTS app.enforce_enrollment_no_overlap();
DROP INDEX IF EXISTS app.idx_enrollments_roster_lookup;
DROP INDEX IF EXISTS app.uq_enrollments_single_open_active;
