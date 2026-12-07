-- Migración 050: Nombres de referencia y revocación en invitaciones de personal (ST-08 / DEC-22)
ALTER TABLE app.invitations
  ADD COLUMN IF NOT EXISTS given_names VARCHAR(100),
  ADD COLUMN IF NOT EXISTS family_names VARCHAR(100),
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS revoked_by UUID REFERENCES app.accounts(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_invitations_school_pending
  ON app.invitations (school_id, created_at DESC)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;
