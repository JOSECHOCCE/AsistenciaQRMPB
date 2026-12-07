-- Migración 036: Vistas Previas de Enmienda de Padrón de Aula (app.roster_amendment_previews)
-- Conforme a RF-COR-04, docs/10, docs/12 y docs/13

CREATE TABLE IF NOT EXISTS app.roster_amendment_previews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    session_id UUID NOT NULL REFERENCES app.class_sessions(id) ON DELETE CASCADE,
    session_version INT NOT NULL,
    reason TEXT NOT NULL,
    add_student_ids UUID[] NOT NULL DEFAULT '{}',
    remove_student_ids UUID[] NOT NULL DEFAULT '{}',
    added_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    removed_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    affected_records JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    state VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    version INT NOT NULL DEFAULT 1,
    CONSTRAINT chk_roster_amendment_previews_state CHECK (state IN ('PENDING', 'CONSUMED', 'EXPIRED', 'CANCELLED')),
    CONSTRAINT chk_roster_amendment_previews_ttl CHECK (expires_at >= created_at)
);

CREATE INDEX IF NOT EXISTS idx_roster_amendment_previews_session_state 
    ON app.roster_amendment_previews (session_id, state);

CREATE INDEX IF NOT EXISTS idx_roster_amendment_previews_expires 
    ON app.roster_amendment_previews (state, expires_at) 
    WHERE state = 'PENDING';

GRANT ALL PRIVILEGES ON app.roster_amendment_previews TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.roster_amendment_previews TO asistencia_app;
