-- Migración 033: Resumen de Cierre de Aula (app.close_previews)
-- Conforme a RF-CLA-08, RF-CLA-09, docs/06, docs/12 y docs/13

CREATE TABLE IF NOT EXISTS app.close_previews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    session_id UUID NOT NULL REFERENCES app.class_sessions(id) ON DELETE CASCADE,
    session_version INT NOT NULL,
    roster_version INT NOT NULL,
    counts JSONB NOT NULL,
    absent_student_ids JSONB NOT NULL,
    absent_ids_hash VARCHAR(64) NOT NULL,
    created_by UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    state VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    version INT NOT NULL DEFAULT 1,
    CONSTRAINT chk_close_previews_state CHECK (state IN ('PENDING', 'CONSUMED', 'EXPIRED', 'CANCELLED')),
    CONSTRAINT chk_close_previews_ttl CHECK (expires_at >= created_at)
);

CREATE INDEX IF NOT EXISTS idx_close_previews_session_state 
    ON app.close_previews (session_id, state);

CREATE INDEX IF NOT EXISTS idx_close_previews_expires 
    ON app.close_previews (state, expires_at) 
    WHERE state = 'PENDING';

GRANT ALL PRIVILEGES ON app.close_previews TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.close_previews TO asistencia_app;
