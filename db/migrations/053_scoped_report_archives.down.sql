ALTER TABLE app.exports
  DROP CONSTRAINT chk_export_format,
  ADD CONSTRAINT chk_export_format CHECK (format IN ('PDF', 'CSV', 'XLSX')),
  DROP COLUMN report_context;
