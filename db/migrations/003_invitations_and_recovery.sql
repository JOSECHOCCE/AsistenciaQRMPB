-- Migración 003: Tablas para invitaciones y recuperación de cuentas institucionales
-- Conforme a RF-IAM-02, T-IAM-02 y docs/14_seguridad_privacidad_y_continuidad.md

CREATE TABLE IF NOT EXISTS app.invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    email VARCHAR(255) NOT NULL,
    roles VARCHAR(20)[] NOT NULL,
    guardian_id UUID,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    invited_by UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invitations_token_hash ON app.invitations (token_hash);
CREATE INDEX IF NOT EXISTS idx_invitations_email ON app.invitations (email);

CREATE TABLE IF NOT EXISTS app.account_recovery_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_recovery_tokens_hash ON app.account_recovery_tokens (token_hash);
CREATE INDEX IF NOT EXISTS idx_recovery_tokens_account ON app.account_recovery_tokens (account_id);

GRANT ALL PRIVILEGES ON app.invitations TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.account_recovery_tokens TO asistencia_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON app.invitations TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.account_recovery_tokens TO asistencia_app;
