-- Migración 025: Ejecución de Jobs Internos (job_runs) e Incidentes Operativos (operational_incidents)
-- Conforme a RF-OPS-05, RF-GAT-06, RF-CLA-11, RF-OPS-09, docs/05, docs/12 y docs/18

-- 1. Tabla de Ejecución de Jobs Internos con soporte de lease y fencing
CREATE TABLE IF NOT EXISTS app.job_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES app.schools(id) ON DELETE CASCADE,
    job_name VARCHAR(100) NOT NULL,
    kind VARCHAR(50) NOT NULL,
    state VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    lease_owner VARCHAR(100),
    lease_until TIMESTAMPTZ,
    fencing_token BIGINT NOT NULL DEFAULT 1,
    processed INT NOT NULL DEFAULT 0,
    total INT,
    checkpoint JSONB,
    error_message TEXT,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_job_runs_state CHECK (state IN ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED'))
);

CREATE INDEX IF NOT EXISTS idx_job_runs_name_state 
    ON app.job_runs (job_name, state);

CREATE INDEX IF NOT EXISTS idx_job_runs_lease 
    ON app.job_runs (state, lease_until) 
    WHERE state = 'RUNNING';

-- 2. Tabla de Incidentes Operativos y Calidad (operational_incidents)
CREATE TABLE IF NOT EXISTS app.operational_incidents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    context VARCHAR(20) NOT NULL,
    scope_id UUID NOT NULL,
    kind VARCHAR(50) NOT NULL DEFAULT 'SYSTEM_OUTAGE',
    started_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ,
    reason TEXT NOT NULL,
    created_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_incidents_context CHECK (context IN ('GATE', 'CLASS', 'BOTH')),
    CONSTRAINT chk_incidents_status CHECK (status IN ('ACTIVE', 'RESOLVED'))
);

CREATE INDEX IF NOT EXISTS idx_incidents_scope_status 
    ON app.operational_incidents (school_id, scope_id, status);

GRANT ALL PRIVILEGES ON app.job_runs TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.job_runs TO asistencia_app;

GRANT ALL PRIVILEGES ON app.operational_incidents TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.operational_incidents TO asistencia_app;
