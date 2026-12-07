-- Migración 009: Calendario escolar, suspensiones y excepciones con precedencia explícita
-- Conforme a RF-SCH-04, T-SCH-04 y docs/12_modelo_de_datos_y_transacciones.md

-- 1. Días base del calendario escolar
CREATE TABLE IF NOT EXISTS app.calendar_days (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    academic_year_id UUID NOT NULL REFERENCES app.academic_years(id) ON DELETE RESTRICT,
    date DATE NOT NULL,
    is_school_day BOOLEAN NOT NULL DEFAULT TRUE,
    day_type VARCHAR(20) NOT NULL DEFAULT 'REGULAR',
    description VARCHAR(255),
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_calendar_day_type CHECK (day_type IN ('REGULAR', 'WEEKEND', 'HOLIDAY', 'RECESS')),
    CONSTRAINT uq_calendar_days_school_date UNIQUE (school_id, academic_year_id, date)
);

CREATE INDEX IF NOT EXISTS idx_calendar_days_lookup ON app.calendar_days (school_id, academic_year_id, date);

-- 2. Excepciones al calendario (Overrides) con precedencia explícita
CREATE TABLE IF NOT EXISTS app.calendar_overrides (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    academic_year_id UUID NOT NULL REFERENCES app.academic_years(id) ON DELETE RESTRICT,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    scope_type VARCHAR(20) NOT NULL,
    scope_id UUID,
    kind VARCHAR(30) NOT NULL,
    precedence INT NOT NULL,
    reason VARCHAR(255) NOT NULL,
    is_school_day BOOLEAN NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ,
    revoked_reason VARCHAR(255),
    CONSTRAINT chk_override_dates CHECK (start_date <= end_date),
    CONSTRAINT chk_override_scope_type CHECK (scope_type IN ('SCHOOL', 'LEVEL', 'SHIFT', 'SECTION')),
    CONSTRAINT chk_override_kind CHECK (kind IN ('SUSPENSION', 'HOLIDAY', 'NON_SCHOOL_DAY', 'MAKEUP_DAY')),
    CONSTRAINT chk_override_status CHECK (status IN ('ACTIVE', 'REVOKED')),
    CONSTRAINT chk_override_precedence CHECK (precedence >= 1 AND precedence <= 4)
);

CREATE INDEX IF NOT EXISTS idx_calendar_overrides_lookup ON app.calendar_overrides (school_id, academic_year_id, start_date, end_date, status);

-- 3. Reconciliaciones de calendario (Impacto y previsualización)
CREATE TABLE IF NOT EXISTS app.calendar_reconciliations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    override_id UUID NOT NULL REFERENCES app.calendar_overrides(id) ON DELETE RESTRICT,
    action VARCHAR(30) NOT NULL,
    impact_summary JSONB NOT NULL DEFAULT '{}',
    state VARCHAR(20) NOT NULL DEFAULT 'PREVIEW',
    expires_at TIMESTAMPTZ NOT NULL,
    committed_at TIMESTAMPTZ,
    committed_by UUID REFERENCES app.accounts(id),
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_reconciliation_action CHECK (action IN ('APPLY_SUSPENSION', 'REVOKE_SUSPENSION')),
    CONSTRAINT chk_reconciliation_state CHECK (state IN ('PREVIEW', 'COMMITTED', 'CANCELLED', 'EXPIRED'))
);

CREATE INDEX IF NOT EXISTS idx_calendar_reconciliations_lookup ON app.calendar_reconciliations (school_id, override_id, state);

-- Permisos
GRANT ALL PRIVILEGES ON app.calendar_days TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.calendar_days TO asistencia_app;

GRANT ALL PRIVILEGES ON app.calendar_overrides TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.calendar_overrides TO asistencia_app;

GRANT ALL PRIVILEGES ON app.calendar_reconciliations TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.calendar_reconciliations TO asistencia_app;
