-- Migración 021: Control de Ingreso y Puerta (Jornadas, Padrón Esperado y Exenciones)
-- Conforme a RF-GAT-01, T-GAT-01, docs/02, docs/05 y docs/12

-- 1. Puntos físicos de ingreso al colegio (Portón principal, Puerta secundaria, etc.)
CREATE TABLE IF NOT EXISTS app.gate_points (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    code VARCHAR(50) NOT NULL,
    name VARCHAR(100) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_gate_points_school_code UNIQUE (school_id, code)
);

-- 2. Exenciones escolares por contexto (GATE, CLASS, ALL)
CREATE TABLE IF NOT EXISTS app.exemptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    context VARCHAR(20) NOT NULL DEFAULT 'GATE',
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    reason TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'APPROVED',
    approved_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_exemptions_context CHECK (context IN ('GATE', 'CLASS', 'ALL')),
    CONSTRAINT chk_exemptions_status CHECK (status IN ('APPROVED', 'REVOKED')),
    CONSTRAINT chk_exemptions_dates CHECK (start_date <= end_date)
);

-- 3. Jornadas de puerta diarias por fecha y turno (Independientes por turno mañana/tarde)
CREATE TABLE IF NOT EXISTS app.gate_days (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    school_day DATE NOT NULL,
    shift_id UUID NOT NULL REFERENCES app.shifts(id) ON DELETE RESTRICT,
    schedule_version_id UUID REFERENCES app.schedules(id) ON DELETE RESTRICT,
    state VARCHAR(20) NOT NULL DEFAULT 'OPEN',
    quality_status VARCHAR(30) NOT NULL DEFAULT 'NORMAL',
    opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    opened_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    closed_at TIMESTAMPTZ,
    closed_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_gate_days_school_day_shift UNIQUE (school_id, school_day, shift_id),
    CONSTRAINT chk_gate_days_state CHECK (state IN ('OPEN', 'CLOSING', 'CLOSED', 'CANCELLED')),
    CONSTRAINT chk_gate_days_quality CHECK (quality_status IN ('NORMAL', 'REQUIRES_REVIEW', 'CONTINGENCY'))
);

-- 4. Padrón esperado inmutable (Snapshot de alumnos activos de ese turno en esa fecha)
CREATE TABLE IF NOT EXISTS app.gate_expected (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gate_day_id UUID NOT NULL REFERENCES app.gate_days(id) ON DELETE CASCADE,
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    section_id UUID NOT NULL REFERENCES app.sections(id) ON DELETE RESTRICT,
    enrollment_snapshot JSONB NOT NULL,
    exempt BOOLEAN NOT NULL DEFAULT FALSE,
    exemption_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_gate_expected_day_student UNIQUE (gate_day_id, student_id)
);

-- Índices de consulta y rendimiento
CREATE INDEX IF NOT EXISTS idx_gate_points_school_active ON app.gate_points (school_id, active);
CREATE INDEX IF NOT EXISTS idx_exemptions_student_dates ON app.exemptions (school_id, student_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_gate_days_school_day ON app.gate_days (school_id, school_day, shift_id, state);
CREATE INDEX IF NOT EXISTS idx_gate_expected_day ON app.gate_expected (gate_day_id, exempt);
CREATE INDEX IF NOT EXISTS idx_gate_expected_student ON app.gate_expected (school_id, student_id);

-- Permisos
GRANT ALL PRIVILEGES ON app.gate_points TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.exemptions TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.gate_days TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.gate_expected TO asistencia_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON app.gate_points TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.exemptions TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.gate_days TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.gate_expected TO asistencia_app;
