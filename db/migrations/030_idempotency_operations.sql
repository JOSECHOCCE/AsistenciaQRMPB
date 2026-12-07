-- 030_idempotency_operations.sql
-- Amplía app.idempotency_records para admitir reservación inicial (PENDING) sin cuerpo de respuesta previo,
-- y defaults automáticos para TTL/expiración.

ALTER TABLE app.idempotency_records 
    ALTER COLUMN response_body DROP NOT NULL,
    ALTER COLUMN http_status DROP NOT NULL,
    ALTER COLUMN expires_at SET DEFAULT (NOW() + INTERVAL '7 days');

CREATE INDEX IF NOT EXISTS idx_idempotency_records_key_op 
    ON app.idempotency_records (idempotency_key, operation_name);

GRANT SELECT, INSERT, UPDATE, DELETE ON app.idempotency_records TO asistencia_app;
GRANT ALL PRIVILEGES ON app.idempotency_records TO asistencia_migrator;
