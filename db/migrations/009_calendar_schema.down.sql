-- Rollback Migración 009: Calendario escolar y excepciones
DROP TABLE IF EXISTS app.calendar_reconciliations CASCADE;
DROP TABLE IF EXISTS app.calendar_overrides CASCADE;
DROP TABLE IF EXISTS app.calendar_days CASCADE;
