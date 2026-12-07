-- 057_telegram_gate_notifications.sql
-- Suscripciones, tokens de enlace /start y trazabilidad de envíos Telegram de Puerta (Fase 2, ADR-20, docs/17)

CREATE TABLE IF NOT EXISTS app.guardian_telegram_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    guardian_id UUID NOT NULL REFERENCES app.guardians(id) ON DELETE CASCADE,
    chat_id BIGINT NOT NULL,
    telegram_username VARCHAR(64),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ,
    revoked_reason TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_guardian_telegram_sub UNIQUE (school_id, guardian_id),
    CONSTRAINT chk_guardian_telegram_status CHECK (status IN ('ACTIVE', 'REVOKED', 'BLOCKED'))
);

CREATE INDEX IF NOT EXISTS idx_guardian_telegram_sub_chat
    ON app.guardian_telegram_subscriptions (chat_id, status);

CREATE TABLE IF NOT EXISTS app.guardian_telegram_link_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    guardian_id UUID NOT NULL REFERENCES app.guardians(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_tg_token_expiry CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_guardian_telegram_tokens_pending
    ON app.guardian_telegram_link_tokens (school_id, guardian_id, expires_at DESC)
    WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS app.telegram_notification_dispatches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES app.outbox_events(event_id) ON DELETE CASCADE,
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    guardian_id UUID NOT NULL REFERENCES app.guardians(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE CASCADE,
    status VARCHAR(24) NOT NULL,
    provider_message_id VARCHAR(64),
    error_code VARCHAR(64),
    error_message TEXT,
    attempts INT NOT NULL DEFAULT 0,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_tg_dispatch_event_guardian UNIQUE (event_id, guardian_id),
    CONSTRAINT chk_tg_dispatch_status CHECK (status IN ('PENDING', 'PROVIDER_ACCEPTED', 'REJECTED', 'FAILED', 'CANCELLED'))
);

CREATE INDEX IF NOT EXISTS idx_tg_dispatch_guardian_status
    ON app.telegram_notification_dispatches (guardian_id, status);

CREATE TABLE IF NOT EXISTS app.telegram_bot_state (
    bot_key VARCHAR(64) PRIMARY KEY,
    last_update_id BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_outbox_events_type_occurred
    ON app.outbox_events (event_type, occurred_at);

GRANT ALL PRIVILEGES ON app.guardian_telegram_subscriptions TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.guardian_telegram_link_tokens TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.telegram_notification_dispatches TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.telegram_bot_state TO asistencia_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON app.guardian_telegram_subscriptions TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.guardian_telegram_link_tokens TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.telegram_notification_dispatches TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.telegram_bot_state TO asistencia_app;
