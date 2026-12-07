-- Reversión de Migración 024

DROP TABLE IF EXISTS app.idempotency_records CASCADE;
DROP TABLE IF EXISTS app.outbox_events CASCADE;
DROP TABLE IF EXISTS app.gate_entries CASCADE;
