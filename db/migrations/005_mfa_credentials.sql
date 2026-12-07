-- Migración 005: Tablas para TOTP MFA y enrolamiento administrativo
-- Conforme a RF-IAM-04, T-IAM-04 y docs/14_seguridad_privacidad_y_continuidad.md

CREATE TABLE IF NOT EXISTS app.account_mfa (
    account_id UUID PRIMARY KEY REFERENCES app.accounts(id) ON DELETE CASCADE,
    secret VARCHAR(64) NOT NULL,
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app.mfa_enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
    secret VARCHAR(64) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mfa_enrollments_account ON app.mfa_enrollments (account_id);

GRANT ALL PRIVILEGES ON app.account_mfa TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.mfa_enrollments TO asistencia_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON app.account_mfa TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.mfa_enrollments TO asistencia_app;
