-- Migración 039: Políticas de retención y solicitudes de privacidad (RF-OPS-06, docs/14 §6, T-OPS-06)
-- Conforme a Ley 29733 / DS 016-2024-JUS y catálogo de operaciones

CREATE TABLE IF NOT EXISTS app.retention_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE CASCADE,
    category VARCHAR(50) NOT NULL,
    retention_days INT NOT NULL CHECK (retention_days > 0),
    action VARCHAR(30) NOT NULL DEFAULT 'PURGE',
    legal_basis TEXT NOT NULL,
    created_by UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    approved_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_retention_policy_category UNIQUE (school_id, category),
    CONSTRAINT chk_retention_action CHECK (action IN ('PURGE', 'ANONYMIZE'))
);

CREATE TABLE IF NOT EXISTS app.privacy_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE CASCADE,
    requester_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    request_type VARCHAR(50) NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING_REVIEW',
    details TEXT NOT NULL,
    decision_reason TEXT,
    decided_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ,
    has_active_controversy BOOLEAN NOT NULL DEFAULT false,
    controversy_notes TEXT,
    executed_at TIMESTAMPTZ,
    executed_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_privacy_request_type CHECK (
        request_type IN ('ARCO_ACCESS', 'ARCO_RECTIFICATION', 'ARCO_CANCELLATION', 'ARCO_OPPOSITION', 'RETENTION_REVIEW')
    ),
    CONSTRAINT chk_privacy_request_status CHECK (
        status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'EXECUTED')
    )
);

CREATE INDEX IF NOT EXISTS idx_retention_policies_school ON app.retention_policies (school_id, category);
CREATE INDEX IF NOT EXISTS idx_privacy_requests_lookup ON app.privacy_requests (school_id, student_id, requester_id, status);

GRANT ALL PRIVILEGES ON app.retention_policies TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.retention_policies TO asistencia_app;

GRANT ALL PRIVILEGES ON app.privacy_requests TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.privacy_requests TO asistencia_app;
