-- Migración 027: Control de Asistencia en Aula (class_sessions y class_roster)
-- Conforme a RF-CLA-01, RF-CLA-02, docs/02, docs/06, docs/12 y docs/13

-- 1. Tabla de Sesiones Diarias de Asistencia en Aula
CREATE TABLE IF NOT EXISTS app.class_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    section_id UUID NOT NULL REFERENCES app.sections(id) ON DELETE RESTRICT,
    school_day DATE NOT NULL,
    state VARCHAR(20) NOT NULL DEFAULT 'PLANNED',
    quality_status VARCHAR(30) NOT NULL DEFAULT 'NORMAL',
    owner_id UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    ownership_version INT NOT NULL DEFAULT 0,
    opened_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    opened_at TIMESTAMPTZ,
    closed_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    closed_at TIMESTAMPTZ,
    schedule_version_id UUID REFERENCES app.schedules(id) ON DELETE RESTRICT,
    roster_version INT NOT NULL DEFAULT 1,
    closure_cycle INT NOT NULL DEFAULT 1,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_class_sessions_school_section_day UNIQUE (school_id, section_id, school_day),
    CONSTRAINT chk_class_sessions_state CHECK (state IN ('PLANNED', 'OPEN', 'CLOSING', 'CLOSED')),
    CONSTRAINT chk_class_sessions_quality CHECK (quality_status IN ('NORMAL', 'REQUIRES_REVIEW'))
);

CREATE INDEX IF NOT EXISTS idx_class_sessions_school_day 
    ON app.class_sessions (school_id, school_day, state);

CREATE INDEX IF NOT EXISTS idx_class_sessions_section 
    ON app.class_sessions (school_id, section_id, school_day);

CREATE INDEX IF NOT EXISTS idx_class_sessions_owner 
    ON app.class_sessions (school_id, owner_id) 
    WHERE state = 'OPEN';

-- 2. Padrón Esperado Inmutable de Aula (Snapshot al materializar/iniciar)
CREATE TABLE IF NOT EXISTS app.class_roster (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID NOT NULL REFERENCES app.class_sessions(id) ON DELETE CASCADE,
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    enrollment_snapshot JSONB NOT NULL,
    exempt BOOLEAN NOT NULL DEFAULT FALSE,
    exemption_reason TEXT,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_class_roster_session_student UNIQUE (session_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_class_roster_session 
    ON app.class_roster (session_id, student_id);

GRANT ALL PRIVILEGES ON app.class_sessions TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.class_sessions TO asistencia_app;

GRANT ALL PRIVILEGES ON app.class_roster TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.class_roster TO asistencia_app;
