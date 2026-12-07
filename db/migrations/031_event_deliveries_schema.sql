-- 031_event_deliveries_schema.sql
-- Tabla para entrega de eventos internos del Outbox con leases y tokens de fencing (RF-OPS-03, docs/12, docs/17)

CREATE TABLE IF NOT EXISTS app.event_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES app.outbox_events(event_id) ON DELETE CASCADE,
    consumer VARCHAR(100) NOT NULL,
    state VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    attempts INT NOT NULL DEFAULT 0,
    max_attempts INT NOT NULL DEFAULT 5,
    lease_owner VARCHAR(100),
    lease_until TIMESTAMPTZ,
    fencing_token BIGINT NOT NULL DEFAULT 0,
    last_error TEXT,
    next_attempt TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    delivered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_event_deliveries_event_consumer UNIQUE (event_id, consumer),
    CONSTRAINT chk_event_deliveries_state CHECK (state IN ('PENDING', 'PROCESSING', 'DELIVERED', 'FAILED', 'DEAD_LETTER'))
);

CREATE INDEX IF NOT EXISTS idx_event_deliveries_claim
    ON app.event_deliveries (consumer, state, next_attempt);

CREATE INDEX IF NOT EXISTS idx_event_deliveries_event
    ON app.event_deliveries (event_id);

GRANT ALL PRIVILEGES ON app.event_deliveries TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.event_deliveries TO asistencia_app;
