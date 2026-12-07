-- Migración 012: Fotografías privadas de estudiantes
-- Conforme a RF-STU-02, T-STU-02 y docs/14_seguridad_privacidad_y_continuidad.md

CREATE TABLE IF NOT EXISTS app.student_photos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    file_hash VARCHAR(64) NOT NULL,
    mime_type VARCHAR(50) NOT NULL,
    byte_size INT NOT NULL,
    image_data BYTEA NOT NULL,
    thumbnail_data BYTEA,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    CONSTRAINT chk_student_photo_status CHECK (status IN ('ACTIVE', 'SUPERSEDED'))
);

-- Solo una fotografía activa por estudiante a la vez
CREATE UNIQUE INDEX IF NOT EXISTS idx_student_photos_active ON app.student_photos (school_id, student_id) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_student_photos_history ON app.student_photos (school_id, student_id, created_at DESC);

GRANT ALL PRIVILEGES ON app.student_photos TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.student_photos TO asistencia_app;
