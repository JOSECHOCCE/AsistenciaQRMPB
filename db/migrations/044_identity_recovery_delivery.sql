-- Identity access mail only; never attendance notifications or plaintext contacts/tokens.
CREATE TABLE app.identity_recovery_deliveries (
  id UUID PRIMARY KEY,
  correlation_id UUID NOT NULL,
  payload BYTEA,
  message_id TEXT NOT NULL,
  token_id UUID REFERENCES app.account_recovery_tokens(id) ON DELETE SET NULL,
  state TEXT NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING','SENDING','SENT','IGNORED','FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 6),
  lease_owner UUID,
  lease_until TIMESTAMPTZ,
  fence BIGINT NOT NULL DEFAULT 0,
  available_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp() + interval '24 hours',
  last_error TEXT CHECK (last_error IN ('SMTP_UNAVAILABLE','PAYLOAD_INVALID','PROCESSING_UNAVAILABLE','EXPIRED','ATTEMPTS_EXHAUSTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((state IN ('PENDING','SENDING') AND payload IS NOT NULL) OR
         (state IN ('SENT','IGNORED','FAILED') AND payload IS NULL)),
  CHECK ((state = 'SENDING' AND lease_owner IS NOT NULL AND lease_until IS NOT NULL) OR
         (state <> 'SENDING' AND lease_owner IS NULL AND lease_until IS NULL))
);
CREATE INDEX identity_recovery_claim_idx ON app.identity_recovery_deliveries(available_at,created_at)
  WHERE state IN ('PENDING','SENDING');
GRANT ALL PRIVILEGES ON app.identity_recovery_deliveries TO asistencia_migrator;
GRANT SELECT,INSERT,UPDATE,DELETE ON app.identity_recovery_deliveries TO asistencia_app;
