CREATE TABLE app.family_flyer_batches (
  id UUID PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
  academic_year_id UUID NOT NULL REFERENCES app.academic_years(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
  scope_label TEXT NOT NULL,
  file_name TEXT NOT NULL,
  generated_count INTEGER NOT NULL CHECK (generated_count > 0),
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > issued_at),
  encrypted_pdf BYTEA NOT NULL
);

CREATE INDEX idx_family_flyer_batches_year
  ON app.family_flyer_batches (school_id, academic_year_id, issued_at DESC, id DESC);

GRANT SELECT, INSERT ON app.family_flyer_batches TO asistencia_app;
