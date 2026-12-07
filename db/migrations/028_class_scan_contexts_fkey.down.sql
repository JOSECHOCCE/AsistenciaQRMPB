-- Rollback Migración 028: class_scan_contexts_fkey

DROP INDEX IF EXISTS app.idx_scan_previews_target_class;
DROP INDEX IF EXISTS app.idx_scan_contexts_class_session;

ALTER TABLE app.scan_contexts DROP CONSTRAINT IF EXISTS fk_scan_contexts_class_session;
