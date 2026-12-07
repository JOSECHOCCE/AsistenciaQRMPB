-- Migración 020: Lotes de Carnets Escolares
-- Conforme a RF-QR-02, T-QR-02, docs/09 y docs/12

CREATE TABLE IF NOT EXISTS app.card_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    batch_type VARCHAR(20) NOT NULL DEFAULT 'SECTION',
    section_id UUID REFERENCES app.sections(id) ON DELETE SET NULL,
    total_students INT NOT NULL,
    pdf_artifact_path VARCHAR(500),
    pdf_checksum VARCHAR(64),
    status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    CONSTRAINT chk_card_batch_type CHECK (batch_type IN ('SECTION', 'STUDENT_LIST', 'FULL_SCHOOL')),
    CONSTRAINT chk_card_batch_status CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'))
);

CREATE TABLE IF NOT EXISTS app.card_batch_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id UUID NOT NULL REFERENCES app.card_batches(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    credential_id UUID NOT NULL REFERENCES app.student_qr_credentials(id) ON DELETE RESTRICT,
    reissued BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_card_batches_school ON app.card_batches (school_id, status);
CREATE INDEX IF NOT EXISTS idx_card_batch_items_batch ON app.card_batch_items (batch_id);

GRANT ALL PRIVILEGES ON app.card_batches TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.card_batch_items TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.card_batches TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.card_batch_items TO asistencia_app;
