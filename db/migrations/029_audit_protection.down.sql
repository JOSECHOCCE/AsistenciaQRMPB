DROP TRIGGER audit_events_sanitize ON app.audit_events;
DROP FUNCTION app.protect_audit_insert();
DROP FUNCTION app.sanitize_audit_json(JSONB);
DROP FUNCTION app.sanitize_audit_text(TEXT);
DROP INDEX app.idx_audit_school_page;
DROP INDEX app.idx_audit_school_object_page;
