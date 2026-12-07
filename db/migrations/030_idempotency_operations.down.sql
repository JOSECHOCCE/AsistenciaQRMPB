-- 030_idempotency_operations.down.sql
DROP INDEX IF EXISTS app.idx_idempotency_records_key_op;

ALTER TABLE app.idempotency_records 
    ALTER COLUMN expires_at DROP DEFAULT;
