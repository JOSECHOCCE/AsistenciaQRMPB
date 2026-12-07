-- Migración 041: Ensayos de Restauración y Reconciliación (RF-OPS-08, docs/18 §4, T-OPS-08)

CREATE TABLE IF NOT EXISTS app.restore_rehearsals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    backup_id UUID NOT NULL REFERENCES app.backups(id) ON DELETE RESTRICT,
    actor_id UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    target_environment VARCHAR(50) NOT NULL DEFAULT 'ISOLATED_SANDBOX',
    status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED',
    external_deliveries_disabled BOOLEAN NOT NULL DEFAULT true,
    recovery_point_at TIMESTAMPTZ NOT NULL,
    restored_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    manifest_checksum_valid BOOLEAN NOT NULL DEFAULT false,
    database_integrity BOOLEAN NOT NULL DEFAULT false,
    storage_integrity BOOLEAN NOT NULL DEFAULT false,
    both_attendances_verified BOOLEAN NOT NULL DEFAULT false,
    links_verified BOOLEAN NOT NULL DEFAULT false,
    artifacts_verified BOOLEAN NOT NULL DEFAULT false,
    sessions_and_closures_verified BOOLEAN NOT NULL DEFAULT false,
    invitations_deactivated_count INT NOT NULL DEFAULT 0,
    reconciliation_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_restore_status CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'FAILED', 'VERIFIED'))
);

CREATE INDEX IF NOT EXISTS idx_restore_rehearsals_school ON app.restore_rehearsals (school_id, created_at DESC);

GRANT ALL PRIVILEGES ON app.restore_rehearsals TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.restore_rehearsals TO asistencia_app;
