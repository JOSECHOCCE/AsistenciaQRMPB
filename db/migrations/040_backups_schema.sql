-- Migración 040: Respaldo Completo Cifrado con Manifest y Checksums (RF-OPS-07, docs/18 §4, T-OPS-07)

CREATE TABLE IF NOT EXISTS app.backups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    actor_id UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    backup_type VARCHAR(30) NOT NULL DEFAULT 'FULL',
    is_complete BOOLEAN NOT NULL DEFAULT false,
    status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED',
    destination_target VARCHAR(50) NOT NULL DEFAULT 'ISOLATED_SECONDARY_STORAGE',
    destination_path VARCHAR(255) NOT NULL,
    encryption_algorithm VARCHAR(50) NOT NULL DEFAULT 'AES-GCM-256',
    manifest JSONB NOT NULL,
    manifest_checksum VARCHAR(64) NOT NULL,
    size_bytes BIGINT NOT NULL DEFAULT 0,
    verified_at TIMESTAMPTZ,
    verified_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_backup_type CHECK (backup_type IN ('FULL', 'DATABASE_ONLY', 'STORAGE_ONLY')),
    CONSTRAINT chk_backup_status CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED', 'VERIFIED'))
);

CREATE INDEX IF NOT EXISTS idx_backups_school_lookup ON app.backups (school_id, status, created_at DESC);

GRANT ALL PRIVILEGES ON app.backups TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.backups TO asistencia_app;
