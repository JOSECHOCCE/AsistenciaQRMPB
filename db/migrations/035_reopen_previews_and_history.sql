-- Migración 035: Reapertura Administrativa de Aula (app.reopen_previews y closure_history)
-- Conforme a RF-CLA-12, docs/06, docs/10, docs/12 y docs/13

ALTER TABLE app.class_sessions
    ADD COLUMN IF NOT EXISTS closure_history JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS app.reopen_previews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    session_id UUID NOT NULL REFERENCES app.class_sessions(id) ON DELETE CASCADE,
    session_version INT NOT NULL,
    new_owner_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    reason TEXT NOT NULL,
    return_to_pending JSONB NOT NULL,
    preserved_record_ids JSONB NOT NULL,
    created_by UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    state VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    version INT NOT NULL DEFAULT 1,
    CONSTRAINT chk_reopen_previews_state CHECK (state IN ('PENDING', 'CONSUMED', 'EXPIRED', 'CANCELLED')),
    CONSTRAINT chk_reopen_previews_ttl CHECK (expires_at >= created_at)
);

CREATE INDEX IF NOT EXISTS idx_reopen_previews_session_state 
    ON app.reopen_previews (session_id, state);

CREATE INDEX IF NOT EXISTS idx_reopen_previews_expires 
    ON app.reopen_previews (state, expires_at) 
    WHERE state = 'PENDING';

GRANT ALL PRIVILEGES ON app.reopen_previews TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.reopen_previews TO asistencia_app;
