-- Migración 034: Transferencia y Toma de Control de Sesión de Aula (app.session_transfers)
-- Conforme a RF-CLA-10, docs/03, docs/06, docs/12 y docs/13

CREATE TABLE IF NOT EXISTS app.session_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    session_id UUID NOT NULL REFERENCES app.class_sessions(id) ON DELETE RESTRICT,
    from_account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    to_account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    state VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    reason TEXT NOT NULL,
    cancellation_reason TEXT,
    created_by UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    accepted_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_session_transfers_state CHECK (state IN ('PENDING', 'ACCEPTED', 'CANCELLED')),
    CONSTRAINT chk_session_transfers_distinct_accounts CHECK (from_account_id <> to_account_id)
);

CREATE INDEX IF NOT EXISTS idx_session_transfers_session
    ON app.session_transfers (session_id, state);

CREATE INDEX IF NOT EXISTS idx_session_transfers_to_account
    ON app.session_transfers (to_account_id, state);

GRANT ALL PRIVILEGES ON app.session_transfers TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.session_transfers TO asistencia_app;
