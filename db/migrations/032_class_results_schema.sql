-- Migración 032: Resultados de Asistencia en Aula (app.class_results)
-- Conforme a RF-CLA-04, RF-CLA-05, T-CLA-04, docs/06, docs/12 y docs/13

CREATE TABLE IF NOT EXISTS app.class_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    session_id UUID NOT NULL REFERENCES app.class_sessions(id) ON DELETE RESTRICT,
    scan_context_id UUID REFERENCES app.scan_contexts(id) ON DELETE SET NULL,
    scan_preview_id UUID REFERENCES app.scan_previews(id) ON DELETE SET NULL,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    school_day DATE NOT NULL,
    presence VARCHAR(20) NOT NULL DEFAULT 'PRESENT',
    punctuality VARCHAR(20) NOT NULL DEFAULT 'UNDETERMINED',
    justification VARCHAR(20) NOT NULL DEFAULT 'NONE',
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    effective_arrival_at TIMESTAMPTZ,
    time_source VARCHAR(30) NOT NULL DEFAULT 'SERVER_OBSERVED',
    method VARCHAR(20) NOT NULL DEFAULT 'QR',
    actor_id UUID REFERENCES app.accounts(id) ON DELETE RESTRICT,
    observation TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_class_result_presence CHECK (presence IN ('PRESENT', 'ABSENT', 'EXEMPT', 'PENDING', 'PENDING_REVIEW', 'INVALIDATED')),
    CONSTRAINT chk_class_result_punctuality CHECK (punctuality IN ('ON_TIME', 'LATE', 'UNDETERMINED')),
    CONSTRAINT chk_class_result_justification CHECK (justification IN ('NONE', 'PENDING', 'JUSTIFIED', 'REJECTED')),
    CONSTRAINT chk_class_result_time_source CHECK (time_source IN ('SERVER_OBSERVED', 'DECLARED', 'DECLARED_CORRECTION', 'DECLARED_CONTINGENCY', 'NONE')),
    CONSTRAINT chk_class_result_method CHECK (method IN ('QR', 'MANUAL', 'EXCEPTIONAL', 'CONTINGENCY', 'SYSTEM_CLOSURE')),
    CONSTRAINT chk_class_result_status CHECK (status IN ('ACTIVE', 'INVALIDATED'))
);

-- Unicidad estricta: Máximo un registro activo por alumno por sesión de aula
CREATE UNIQUE INDEX IF NOT EXISTS idx_class_results_unique_active_session_student 
    ON app.class_results (session_id, student_id) 
    WHERE status = 'ACTIVE';

-- Unicidad diaria: Máximo un registro activo por alumno por jornada escolar de aula
CREATE UNIQUE INDEX IF NOT EXISTS idx_class_results_unique_active_school_student_day 
    ON app.class_results (school_id, student_id, school_day) 
    WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_class_results_session_status 
    ON app.class_results (session_id, status);

CREATE INDEX IF NOT EXISTS idx_class_results_school_day 
    ON app.class_results (school_id, school_day, status);

CREATE INDEX IF NOT EXISTS idx_class_results_student_history 
    ON app.class_results (school_id, student_id, recorded_at);

GRANT ALL PRIVILEGES ON app.class_results TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.class_results TO asistencia_app;
