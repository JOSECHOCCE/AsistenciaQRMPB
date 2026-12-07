DROP TABLE IF EXISTS app.reopen_previews CASCADE;
ALTER TABLE app.class_sessions DROP COLUMN IF EXISTS closure_history;
