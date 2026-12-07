-- Migración 051: Códigos QR familiares de activación de un solo uso (ST-10 / DEC-23)
CREATE TABLE IF NOT EXISTS app.family_activation_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
  student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
  code_hint VARCHAR(24) NOT NULL,
  code_hash VARCHAR(64) NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  consumed_by_guardian_id UUID REFERENCES app.guardians(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_family_codes_student_pending
  ON app.family_activation_codes (school_id, student_id, created_at DESC)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

GRANT ALL PRIVILEGES ON app.family_activation_codes TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.family_activation_codes TO asistencia_app;
