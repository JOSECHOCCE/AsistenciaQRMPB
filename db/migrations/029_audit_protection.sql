-- T-OPS-01: protect every audit INSERT, including direct domain SQL.
-- Existing rows are never rewritten; the reader also sanitizes legacy text.
CREATE FUNCTION app.sanitize_audit_text(value TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT regexp_replace(
    regexp_replace(
      regexp_replace(value, 'data:image/[^[:space:];]+;base64,[A-Za-z0-9+/=]+', '[REDACTED]', 'gi'),
      '[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}', '[REDACTED]', 'g'),
    '[A-Za-z0-9_+/=-]{43,}', '[REDACTED]', 'g');
$$;

CREATE FUNCTION app.sanitize_audit_json(value JSONB) RETURNS JSONB
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  result JSONB;
  item RECORD;
  normalized_key TEXT;
BEGIN
  CASE jsonb_typeof(value)
    WHEN 'object' THEN
      result := '{}'::jsonb;
      FOR item IN SELECT key, val FROM jsonb_each(value) AS e(key, val) LOOP
        normalized_key := regexp_replace(lower(item.key), '[^a-z0-9]', '', 'g');
        IF normalized_key IN ('tokenhash', 'checksum', 'sha256')
           AND jsonb_typeof(item.val) = 'string'
           AND (item.val #>> '{}') ~ '^[[:xdigit:]]{64}$' THEN
          result := result || jsonb_build_object(item.key, item.val);
        ELSIF normalized_key ~ '(password|secret|token|jwt|authorization|cookie|photodata|photobytes|imagedata|imagebytes|base64)$'
           OR normalized_key IN ('qr', 'qrcode', 'photo', 'image', 'mfacode', 'totpcode') THEN
          result := result || jsonb_build_object(item.key, '[REDACTED]'::text);
        ELSE
          result := result || jsonb_build_object(app.sanitize_audit_text(item.key), app.sanitize_audit_json(item.val));
        END IF;
      END LOOP;
      RETURN result;
    WHEN 'array' THEN
      SELECT COALESCE(jsonb_agg(app.sanitize_audit_json(e.val) ORDER BY e.ordinal), '[]'::jsonb)
        INTO result FROM jsonb_array_elements(value) WITH ORDINALITY AS e(val, ordinal);
      RETURN result;
    WHEN 'string' THEN RETURN to_jsonb(app.sanitize_audit_text(value #>> '{}'));
    ELSE RETURN value;
  END CASE;
END;
$$;

CREATE FUNCTION app.protect_audit_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.action := app.sanitize_audit_text(NEW.action);
  NEW.object_type := app.sanitize_audit_text(NEW.object_type);
  NEW.object_id := app.sanitize_audit_text(NEW.object_id);
  NEW.reason := app.sanitize_audit_text(NEW.reason);
  NEW.details := app.sanitize_audit_json(NEW.details);
  IF NEW.correlation_id IS NULL OR NEW.correlation_id !~*
    '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
    NEW.correlation_id := gen_random_uuid()::text;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER audit_events_sanitize BEFORE INSERT ON app.audit_events
FOR EACH ROW EXECUTE FUNCTION app.protect_audit_insert();

REVOKE ALL ON FUNCTION app.sanitize_audit_text(TEXT), app.sanitize_audit_json(JSONB), app.protect_audit_insert() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sanitize_audit_text(TEXT), app.sanitize_audit_json(JSONB), app.protect_audit_insert() TO asistencia_app;
CREATE INDEX idx_audit_school_page ON app.audit_events (school_id, occurred_at DESC, id DESC);
CREATE INDEX idx_audit_school_object_page ON app.audit_events (school_id, object_id, occurred_at DESC, id DESC);
