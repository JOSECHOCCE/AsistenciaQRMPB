-- Migración 010: Asignaciones de personal, tutores de sección y reemplazos temporales
-- Conforme a RF-SCH-05, T-SCH-05 y docs/12_modelo_de_datos_y_transacciones.md

CREATE TABLE IF NOT EXISTS app.section_staff_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    section_id UUID NOT NULL REFERENCES app.sections(id) ON DELETE RESTRICT,
    account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    role_type VARCHAR(30) NOT NULL,
    weekdays INT[],
    valid_from DATE NOT NULL,
    valid_to DATE,
    assigned_by UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ,
    revoked_reason VARCHAR(255),
    CONSTRAINT chk_staff_role_type CHECK (role_type IN ('TUTOR', 'FIRST_REGISTRAR', 'SUBSTITUTE')),
    CONSTRAINT chk_staff_status CHECK (status IN ('ACTIVE', 'REVOKED')),
    CONSTRAINT chk_staff_dates CHECK (valid_to IS NULL OR valid_from <= valid_to)
);

CREATE INDEX IF NOT EXISTS idx_staff_assignments_lookup ON app.section_staff_assignments (school_id, section_id, account_id, status);
CREATE INDEX IF NOT EXISTS idx_staff_assignments_dates ON app.section_staff_assignments (school_id, section_id, valid_from, valid_to);

GRANT ALL PRIVILEGES ON app.section_staff_assignments TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.section_staff_assignments TO asistencia_app;
