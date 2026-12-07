-- Rollback de Migración 001: Fundación inicial

DROP TABLE IF EXISTS app.audit_events CASCADE;
DROP TABLE IF EXISTS app.scope_grants CASCADE;
DROP TABLE IF EXISTS app.account_roles CASCADE;
DROP TABLE IF EXISTS app.accounts CASCADE;
DROP TABLE IF EXISTS app.academic_years CASCADE;
DROP TABLE IF EXISTS app.schools CASCADE;
DROP TABLE IF EXISTS app.schema_migrations CASCADE;
DROP SCHEMA IF EXISTS app CASCADE;
