-- Distributed, identity-keyed login attempt windows. Never store raw credentials.
CREATE TABLE app.auth_login_limits (
  key_hash TEXT PRIMARY KEY CHECK (length(key_hash) = 64),
  attempts INTEGER NOT NULL CHECK (attempts BETWEEN 1 AND 10),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX auth_login_limits_expiry_idx ON app.auth_login_limits (expires_at);
GRANT ALL PRIVILEGES ON app.auth_login_limits TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.auth_login_limits TO asistencia_app;
