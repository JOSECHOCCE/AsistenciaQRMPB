-- Migración 022: Contextos de Escaneo para Control de Ingreso (Puerta) y Aula
-- Conforme a RF-GAT-02, T-GAT-02, docs/05 y docs/12

CREATE TABLE IF NOT EXISTS app.scan_contexts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    actor_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    context VARCHAR(20) NOT NULL DEFAULT 'GATE',
    gate_day_id UUID REFERENCES app.gate_days(id) ON DELETE CASCADE,
    gate_point_id UUID REFERENCES app.gate_points(id) ON DELETE SET NULL,
    class_session_id UUID,
    device_info JSONB NOT NULL DEFAULT '{}'::jsonb,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_scan_context_type CHECK (context IN ('GATE', 'CLASS')),
    CONSTRAINT chk_gate_scan_context_refs CHECK (
        (context = 'GATE' AND gate_day_id IS NOT NULL AND gate_point_id IS NOT NULL) OR
        (context = 'CLASS')
    )
);

CREATE INDEX IF NOT EXISTS idx_scan_contexts_actor_active 
    ON app.scan_contexts (school_id, actor_id, active);

CREATE INDEX IF NOT EXISTS idx_scan_contexts_gate_day 
    ON app.scan_contexts (gate_day_id, active);

GRANT ALL PRIVILEGES ON app.scan_contexts TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.scan_contexts TO asistencia_app;
