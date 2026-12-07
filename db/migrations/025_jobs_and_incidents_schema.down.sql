-- Rollback de Migración 025: app.operational_incidents y app.job_runs

DROP TABLE IF EXISTS app.operational_incidents CASCADE;
DROP TABLE IF EXISTS app.job_runs CASCADE;
