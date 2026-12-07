-- Reversión 050: retirar columnas aditivas de invitaciones de personal (ST-08 / DEC-22)
DROP INDEX IF EXISTS app.idx_invitations_school_pending;

ALTER TABLE app.invitations
  DROP COLUMN IF EXISTS revoked_by,
  DROP COLUMN IF EXISTS revoked_at,
  DROP COLUMN IF EXISTS family_names,
  DROP COLUMN IF EXISTS given_names;
