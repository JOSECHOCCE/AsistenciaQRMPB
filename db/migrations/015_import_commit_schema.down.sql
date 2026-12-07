ALTER TABLE app.import_rows DROP COLUMN IF EXISTS commit_status;
ALTER TABLE app.import_jobs DROP COLUMN IF EXISTS commit_summary;
ALTER TABLE app.import_jobs DROP COLUMN IF EXISTS committed_by;
