-- Migración 002: Credenciales de cuentas locales para autenticación
-- Conforme a RF-IAM-01 y T-IAM-01

ALTER TABLE app.accounts ADD COLUMN IF NOT EXISTS password_hash VARCHAR(255);
