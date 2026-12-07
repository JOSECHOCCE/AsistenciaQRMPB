-- Migración 013: Matrícula histórica de estudiantes
-- Conforme a RF-STU-03, T-STU-03 y docs/12_modelo_de_datos_y_transacciones.md

CREATE TABLE IF NOT EXISTS app.enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    academic_year_id UUID NOT NULL REFERENCES app.academic_years(id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    section_id UUID NOT NULL REFERENCES app.sections(id) ON DELETE RESTRICT,
    valid_from DATE NOT NULL,
    valid_to DATE,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    reason TEXT,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    CONSTRAINT chk_enrollment_dates CHECK (valid_to IS NULL OR valid_from <= valid_to),
    CONSTRAINT chk_enrollment_status CHECK (status IN ('ACTIVE', 'TRANSFERRED', 'CANCELLED'))
);

CREATE INDEX IF NOT EXISTS idx_enrollments_student ON app.enrollments (school_id, student_id, valid_from);
CREATE INDEX IF NOT EXISTS idx_enrollments_section ON app.enrollments (school_id, section_id, valid_from);
CREATE INDEX IF NOT EXISTS idx_enrollments_year ON app.enrollments (school_id, academic_year_id, status);

GRANT ALL PRIVILEGES ON app.enrollments TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.enrollments TO asistencia_app;
