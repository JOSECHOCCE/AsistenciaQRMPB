-- Migración 011: Gestión de estudiantes y padrón
-- Conforme a RF-STU-01, T-STU-01 y docs/12_modelo_de_datos_y_transacciones.md

CREATE TABLE IF NOT EXISTS app.students (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    code VARCHAR(50) NOT NULL,
    given_names VARCHAR(100) NOT NULL,
    family_names VARCHAR(100) NOT NULL,
    document_type VARCHAR(20) DEFAULT 'DNI',
    document_number VARCHAR(30),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_students_school_code UNIQUE (school_id, code),
    CONSTRAINT chk_student_status CHECK (status IN ('ACTIVE', 'INACTIVE'))
);

CREATE INDEX IF NOT EXISTS idx_students_lookup ON app.students (school_id, status, code);
CREATE INDEX IF NOT EXISTS idx_students_doc ON app.students (school_id, document_number) WHERE document_number IS NOT NULL;

GRANT ALL PRIVILEGES ON app.students TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.students TO asistencia_app;
