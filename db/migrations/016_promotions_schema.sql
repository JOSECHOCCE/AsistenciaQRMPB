-- Migración 016: Simulaciones y confirmación de promoción anual
-- Conforme a RF-STU-06, T-STU-06, docs/02 y docs/09

CREATE TABLE IF NOT EXISTS app.promotion_simulations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    source_year_id UUID NOT NULL REFERENCES app.academic_years(id) ON DELETE RESTRICT,
    target_year_id UUID NOT NULL REFERENCES app.academic_years(id) ON DELETE RESTRICT,
    status VARCHAR(20) NOT NULL DEFAULT 'SIMULATED',
    total_candidates INT NOT NULL DEFAULT 0,
    promoted_count INT NOT NULL DEFAULT 0,
    retained_count INT NOT NULL DEFAULT 0,
    unmapped_count INT NOT NULL DEFAULT 0,
    mappings JSONB NOT NULL DEFAULT '[]'::jsonb,
    simulation_rows JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    committed_at TIMESTAMPTZ,
    committed_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    commit_summary JSONB DEFAULT '{}'::jsonb,
    CONSTRAINT chk_promotion_status CHECK (status IN ('SIMULATED', 'COMMITTED', 'CANCELLED')),
    CONSTRAINT chk_promotion_different_years CHECK (source_year_id <> target_year_id)
);

CREATE INDEX IF NOT EXISTS idx_promotions_school ON app.promotion_simulations (school_id, source_year_id, target_year_id);

GRANT ALL PRIVILEGES ON app.promotion_simulations TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.promotion_simulations TO asistencia_app;
