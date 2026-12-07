-- Rollback Migración 002: Remover columna password_hash en app.accounts

ALTER TABLE app.accounts DROP COLUMN IF EXISTS password_hash;
