-- Migración 047: Integridad de asignaciones del padrón de asistencia (DEC-19 / T-STU-03)
-- Garantiza exclusión real de rangos solapados en PostgreSQL y optimiza consultas del padrón anual.

CREATE UNIQUE INDEX IF NOT EXISTS uq_enrollments_single_open_active
    ON app.enrollments (school_id, student_id, academic_year_id)
    WHERE status = 'ACTIVE' AND valid_to IS NULL;

CREATE INDEX IF NOT EXISTS idx_enrollments_roster_lookup
    ON app.enrollments (school_id, academic_year_id, section_id, status, valid_from);

CREATE OR REPLACE FUNCTION app.enforce_enrollment_no_overlap()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.status IN ('ACTIVE', 'TRANSFERRED') THEN
        PERFORM pg_advisory_xact_lock(
            hashtextextended(
                'enrollment:' || NEW.school_id::text || ':' || NEW.student_id::text || ':' || NEW.academic_year_id::text,
                0
            )
        );

        IF EXISTS (
            SELECT 1
            FROM app.enrollments e
            WHERE e.school_id = NEW.school_id
              AND e.student_id = NEW.student_id
              AND e.academic_year_id = NEW.academic_year_id
              AND e.id <> NEW.id
              AND e.status IN ('ACTIVE', 'TRANSFERRED')
              AND daterange(e.valid_from, e.valid_to, '[]') && daterange(NEW.valid_from, NEW.valid_to, '[]')
        ) THEN
            RAISE EXCEPTION 'Rango de asignación solapado para el estudiante en el año lectivo'
                USING ERRCODE = '23P01';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enrollments_no_overlap ON app.enrollments;
CREATE TRIGGER trg_enrollments_no_overlap
    BEFORE INSERT OR UPDATE OF school_id, student_id, academic_year_id, valid_from, valid_to, status
    ON app.enrollments
    FOR EACH ROW
    EXECUTE FUNCTION app.enforce_enrollment_no_overlap();

GRANT EXECUTE ON FUNCTION app.enforce_enrollment_no_overlap() TO asistencia_migrator, asistencia_app;
