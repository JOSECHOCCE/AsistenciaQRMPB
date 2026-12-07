-- Rollback de migración 005
DROP TABLE IF EXISTS app.mfa_enrollments;
DROP TABLE IF EXISTS app.account_mfa;
