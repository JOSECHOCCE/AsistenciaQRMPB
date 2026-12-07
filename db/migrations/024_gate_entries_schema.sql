-- Migración 024: Control de Ingreso (gate_entries), Eventos Outbox e Idempotencia
-- Conforme a RF-GAT-04, T-GAT-04, docs/05, docs/12 y docs/13

-- 1. Tabla de Ingresos Ordinarios de Puerta
CREATE TABLE IF NOT EXISTS app.gate_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    gate_day_id UUID NOT NULL REFERENCES app.gate_days(id) ON DELETE RESTRICT,
    gate_point_id UUID NOT NULL REFERENCES app.gate_points(id) ON DELETE RESTRICT,
    scan_context_id UUID REFERENCES app.scan_contexts(id) ON DELETE SET NULL,
    scan_preview_id UUID REFERENCES app.scan_previews(id) ON DELETE SET NULL,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    credential_id UUID REFERENCES app.student_qr_credentials(id) ON DELETE SET NULL,
    observed_at TIMESTAMPTZ NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    effective_arrival_at TIMESTAMPTZ NOT NULL,
    time_source VARCHAR(30) NOT NULL DEFAULT 'SERVER_OBSERVED',
    punctuality VARCHAR(20) NOT NULL DEFAULT 'UNDETERMINED',
    justification VARCHAR(20) NOT NULL DEFAULT 'NONE',
    method VARCHAR(20) NOT NULL DEFAULT 'QR',
    actor_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE RESTRICT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_gate_entry_status CHECK (status IN ('ACTIVE', 'INVALIDATED')),
    CONSTRAINT chk_gate_entry_time_source CHECK (time_source IN ('SERVER_OBSERVED', 'DECLARED', 'DECLARED_CORRECTION', 'DECLARED_CONTINGENCY', 'NONE')),
    CONSTRAINT chk_gate_entry_punctuality CHECK (punctuality IN ('ON_TIME', 'LATE', 'UNDETERMINED')),
    CONSTRAINT chk_gate_entry_justification CHECK (justification IN ('NONE', 'PENDING', 'JUSTIFIED', 'REJECTED')),
    CONSTRAINT chk_gate_entry_method CHECK (method IN ('QR', 'MANUAL', 'EXCEPTIONAL', 'CONTINGENCY'))
);

-- Unicidad estricta: Máximo un ingreso activo por alumno por jornada de puerta (turno + fecha)
CREATE UNIQUE INDEX IF NOT EXISTS idx_gate_entries_unique_active_day_student 
    ON app.gate_entries (gate_day_id, student_id) 
    WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_gate_entries_school_date 
    ON app.gate_entries (school_id, gate_day_id, status);

CREATE INDEX IF NOT EXISTS idx_gate_entries_student_history 
    ON app.gate_entries (school_id, student_id, effective_arrival_at);

-- 2. Tabla de Eventos Outbox (Append-Only para mensajería e integración asíncrona)
CREATE TABLE IF NOT EXISTS app.outbox_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL UNIQUE,
    event_type VARCHAR(100) NOT NULL,
    schema_version INT NOT NULL DEFAULT 1,
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    aggregate_type VARCHAR(50) NOT NULL,
    aggregate_id UUID NOT NULL,
    aggregate_version INT NOT NULL DEFAULT 1,
    correlation_id UUID NOT NULL,
    payload JSONB NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_outbox_events_aggregate 
    ON app.outbox_events (aggregate_type, aggregate_id);

CREATE INDEX IF NOT EXISTS idx_outbox_events_school_type 
    ON app.outbox_events (school_id, event_type, occurred_at);

-- 3. Tabla de Registros de Idempotencia de Negocio
CREATE TABLE IF NOT EXISTS app.idempotency_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
    operation_name VARCHAR(100) NOT NULL,
    idempotency_key UUID NOT NULL,
    request_hash VARCHAR(64) NOT NULL,
    state VARCHAR(20) NOT NULL DEFAULT 'COMPLETED',
    http_status INT NOT NULL DEFAULT 201,
    resource_id UUID,
    response_body JSONB NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_idempotency_actor_op_key UNIQUE (actor_id, operation_name, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_records_expires 
    ON app.idempotency_records (expires_at);

-- Permisos DML mínimos
GRANT ALL PRIVILEGES ON app.gate_entries TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.gate_entries TO asistencia_app;

GRANT ALL PRIVILEGES ON app.outbox_events TO asistencia_migrator;
GRANT SELECT, INSERT ON app.outbox_events TO asistencia_app;

GRANT ALL PRIVILEGES ON app.idempotency_records TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.idempotency_records TO asistencia_app;
