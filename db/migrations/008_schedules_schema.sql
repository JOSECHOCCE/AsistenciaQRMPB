-- Migración 008: Horarios versionados independientes de puerta y aula
-- Conforme a RF-SCH-03, T-SCH-03 y docs/12_modelo_de_datos_y_transacciones.md

CREATE TABLE IF NOT EXISTS app.schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    context VARCHAR(20) NOT NULL,
    scope_type VARCHAR(20) NOT NULL,
    scope_id UUID NOT NULL,
    effective_from DATE NOT NULL,
    effective_to DATE,
    open_time TIME NOT NULL,
    late_from TIME NOT NULL,
    close_time TIME NOT NULL,
    punctuality_mode VARCHAR(20) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_schedule_context CHECK (context IN ('GATE', 'CLASS')),
    CONSTRAINT chk_schedule_scope_type CHECK (scope_type IN ('SHIFT', 'SECTION')),
    CONSTRAINT chk_schedule_punctuality_mode CHECK (punctuality_mode IN ('AT_ARRIVAL', 'ROLL_CALL')),
    CONSTRAINT chk_schedule_times CHECK (open_time < late_from AND late_from <= close_time),
    CONSTRAINT chk_schedule_dates CHECK (effective_to IS NULL OR effective_from <= effective_to)
);

CREATE INDEX IF NOT EXISTS idx_schedules_scope_dates ON app.schedules (school_id, context, scope_id, effective_from);

GRANT ALL PRIVILEGES ON app.schedules TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.schedules TO asistencia_app;
