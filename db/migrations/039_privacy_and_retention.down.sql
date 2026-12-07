-- Rollback migración 039: Políticas de retención y solicitudes de privacidad

DROP TABLE IF EXISTS app.privacy_requests CASCADE;
DROP TABLE IF EXISTS app.retention_policies CASCADE;
