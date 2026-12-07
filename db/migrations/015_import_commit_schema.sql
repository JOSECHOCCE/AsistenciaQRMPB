-- Migración 015: Confirmación y trazabilidad de importación masiva (commit idempotente)
-- Conforme a RF-STU-05, T-STU-05, docs/09 y docs/12

ALTER TABLE app.import_jobs 
    ADD COLUMN IF NOT EXISTS committed_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS commit_summary JSONB DEFAULT '{}'::jsonb;

ALTER TABLE app.import_rows 
    ADD COLUMN IF NOT EXISTS commit_status VARCHAR(20) DEFAULT 'PENDING';

-- Asegurar permisos para app
GRANT ALL PRIVILEGES ON app.import_jobs TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.import_rows TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.import_jobs TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.import_rows TO asistencia_app;
