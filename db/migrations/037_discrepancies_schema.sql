-- Migración 037: Discrepancias internas entre Puerta y Aula (app.discrepancies)
-- Conforme a RF-SUP-03, RF-SUP-04, docs/07, docs/10 y docs/12

CREATE TABLE IF NOT EXISTS app.discrepancies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    section_id UUID NOT NULL REFERENCES app.sections(id) ON DELETE RESTRICT,
    school_day DATE NOT NULL,
    discrepancy_type VARCHAR(50) NOT NULL,
    gate_state VARCHAR(30) NOT NULL,
    classroom_state VARCHAR(30) NOT NULL,
    gate_entry_id UUID REFERENCES app.gate_entries(id) ON DELETE SET NULL,
    class_result_id UUID REFERENCES app.class_results(id) ON DELETE SET NULL,
    class_session_id UUID NOT NULL REFERENCES app.class_sessions(id) ON DELETE RESTRICT,
    status VARCHAR(30) NOT NULL DEFAULT 'OPEN',
    assigned_to UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    reason TEXT,
    notes TEXT,
    correction_id UUID REFERENCES app.corrections(id) ON DELETE SET NULL,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_discrepancy_type CHECK (discrepancy_type IN ('ENTRY_ABSENT', 'NO_ENTRY_PRESENT')),
    CONSTRAINT chk_discrepancy_status CHECK (status IN ('OPEN', 'INVESTIGATING', 'RESOLVED', 'DISMISSED')),
    CONSTRAINT uq_discrepancy_idempotent UNIQUE (school_id, student_id, school_day, discrepancy_type)
);

CREATE INDEX IF NOT EXISTS idx_discrepancies_lookup ON app.discrepancies (school_id, school_day, section_id, status);
CREATE INDEX IF NOT EXISTS idx_discrepancies_student ON app.discrepancies (school_id, student_id, school_day);

GRANT ALL PRIVILEGES ON app.discrepancies TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.discrepancies TO asistencia_app;
