-- Migración 026: Tabla de Correcciones y Solicitudes de Asistencia (corrections)
-- Conforme a RF-GAT-07, RF-COR-01, RF-COR-02, docs/05, docs/10, docs/12 y docs/13

CREATE TABLE IF NOT EXISTS app.corrections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    context VARCHAR(20) NOT NULL,
    target_id UUID,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    school_day DATE NOT NULL,
    type VARCHAR(50) NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'SUBMITTED',
    requested_change JSONB NOT NULL DEFAULT '{}',
    reason TEXT NOT NULL,
    evidence_key VARCHAR(500),
    requested_by UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    decided_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ,
    decision_reason TEXT,
    expected_version INT,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_corrections_context CHECK (context IN ('GATE', 'CLASS')),
    CONSTRAINT chk_corrections_type CHECK (type IN (
        'LATE_ARRIVAL', 'WRONG_STUDENT', 'MISSING_RECORD',
        'TIME_CORRECTION', 'JUSTIFICATION', 'ROSTER_AMENDMENT'
    )),
    CONSTRAINT chk_corrections_status CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED', 'WITHDRAWN'))
);

CREATE INDEX IF NOT EXISTS idx_corrections_school_status 
    ON app.corrections (school_id, status);

CREATE INDEX IF NOT EXISTS idx_corrections_student_day 
    ON app.corrections (school_id, student_id, school_day);

CREATE INDEX IF NOT EXISTS idx_corrections_target 
    ON app.corrections (school_id, target_id);

GRANT ALL PRIVILEGES ON app.corrections TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.corrections TO asistencia_app;
