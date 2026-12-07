-- Migración 007: Asignación temporal de aulas físicas a secciones escolares por turno y vigencia
-- Conforme a RF-SCH-02, T-SCH-02 y docs/12_modelo_de_datos_y_transacciones.md

CREATE TABLE IF NOT EXISTS app.room_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    section_id UUID NOT NULL REFERENCES app.sections(id) ON DELETE RESTRICT,
    room_id UUID NOT NULL REFERENCES app.physical_rooms(id) ON DELETE RESTRICT,
    shift_id UUID NOT NULL REFERENCES app.shifts(id) ON DELETE RESTRICT,
    valid_from DATE NOT NULL,
    valid_to DATE,
    ended_at TIMESTAMPTZ,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_room_assignment_dates CHECK (valid_to IS NULL OR valid_from <= valid_to)
);

CREATE INDEX IF NOT EXISTS idx_room_assignments_room_shift ON app.room_assignments (room_id, shift_id, valid_from);
CREATE INDEX IF NOT EXISTS idx_room_assignments_section ON app.room_assignments (section_id, valid_from);

GRANT ALL PRIVILEGES ON app.room_assignments TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.room_assignments TO asistencia_app;
