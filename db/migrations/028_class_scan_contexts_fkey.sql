-- Migración 028: Clave foránea e índices para contextos de escaneo y previews de aula
-- Conforme a RF-CLA-03, T-CLA-03, docs/06 y docs/12

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_name = 'fk_scan_contexts_class_session'
          AND table_schema = 'app'
          AND table_name = 'scan_contexts'
    ) THEN
        ALTER TABLE app.scan_contexts
            ADD CONSTRAINT fk_scan_contexts_class_session
            FOREIGN KEY (class_session_id) REFERENCES app.class_sessions(id) ON DELETE CASCADE;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_scan_contexts_class_session 
    ON app.scan_contexts (class_session_id, active) 
    WHERE context = 'CLASS';

CREATE INDEX IF NOT EXISTS idx_scan_previews_target_class 
    ON app.scan_previews (target_id, state) 
    WHERE context = 'CLASS';
