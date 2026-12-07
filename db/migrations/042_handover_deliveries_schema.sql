-- Migración 042: Manuales, Capacitación y Transferencia Institucional (RF-OPS-11, docs/18 §5-§6, docs/19, T-OPS-11)

CREATE TABLE IF NOT EXISTS app.handover_deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    support_lead_name VARCHAR(150) NOT NULL,
    support_lead_role VARCHAR(100) NOT NULL,
    support_lead_email VARCHAR(150) NOT NULL,
    support_lead_phone VARCHAR(50) NOT NULL,
    data_protection_officer_name VARCHAR(150) NOT NULL,
    data_protection_officer_role VARCHAR(100) NOT NULL,
    data_protection_officer_email VARCHAR(150) NOT NULL,
    data_protection_officer_accreditation VARCHAR(150) NOT NULL,
    repository_url VARCHAR(255) NOT NULL,
    infrastructure_providers JSONB NOT NULL DEFAULT '{}'::jsonb,
    no_personal_account_dependency_confirmed BOOLEAN NOT NULL DEFAULT false,
    verified_restore_rehearsal_id UUID NOT NULL REFERENCES app.restore_rehearsals(id) ON DELETE RESTRICT,
    approved_guides JSONB NOT NULL DEFAULT '[]'::jsonb,
    approved_runbooks JSONB NOT NULL DEFAULT '[]'::jsonb,
    pilot_walkthroughs_verified BOOLEAN NOT NULL DEFAULT false,
    pilot_walkthrough_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    accepted_by_institution BOOLEAN NOT NULL DEFAULT false,
    handover_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_handover_support_lead CHECK (
        length(trim(support_lead_name)) > 0 AND
        length(trim(support_lead_email)) > 0 AND
        length(trim(support_lead_role)) > 0
    ),
    CONSTRAINT chk_handover_dpo CHECK (
        length(trim(data_protection_officer_name)) > 0 AND
        length(trim(data_protection_officer_email)) > 0 AND
        length(trim(data_protection_officer_role)) > 0
    )
);

CREATE INDEX IF NOT EXISTS idx_handover_deliveries_school ON app.handover_deliveries (school_id, created_at DESC);

GRANT ALL PRIVILEGES ON app.handover_deliveries TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.handover_deliveries TO asistencia_app;
