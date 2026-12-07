ALTER TABLE app.exports
  DROP CONSTRAINT chk_export_format,
  ADD CONSTRAINT chk_export_format CHECK (format IN ('PDF', 'CSV', 'XLSX', 'ZIP')),
  ADD COLUMN report_context TEXT CHECK (report_context IN ('GATE', 'CLASSROOM', 'BOTH'));
