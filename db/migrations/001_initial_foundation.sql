-- Migración 001: Fundación inicial (Escuela, Cuentas, Roles y Auditoría)
-- Conforme a docs/11_arquitectura_c4.md y docs/12_modelo_de_datos_y_transacciones.md

CREATE SCHEMA IF NOT EXISTS app;

-- Tabla de versiones de migración
CREATE TABLE IF NOT EXISTS app.schema_migrations (
    version VARCHAR(50) PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    checksum VARCHAR(64) NOT NULL
);

-- 1. Escuelas / Colegios
CREATE TABLE IF NOT EXISTS app.schools (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    timezone VARCHAR(50) NOT NULL DEFAULT 'America/Lima',
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_school_status CHECK (status IN ('ACTIVE', 'INACTIVE', 'ARCHIVED'))
);

-- 2. Años Académicos
CREATE TABLE IF NOT EXISTS app.academic_years (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    name VARCHAR(100) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_academic_dates CHECK (start_date < end_date),
    CONSTRAINT chk_academic_status CHECK (status IN ('ACTIVE', 'INACTIVE', 'CLOSED'))
);

-- 3. Cuentas de Usuario (Personal y Apoderados)
CREATE TABLE IF NOT EXISTS app.accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_provider VARCHAR(50) NOT NULL DEFAULT 'LOCAL',
    auth_subject VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    given_names VARCHAR(100) NOT NULL,
    family_names VARCHAR(100) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    session_epoch INT NOT NULL DEFAULT 1,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_accounts_provider_subject UNIQUE (auth_provider, auth_subject),
    CONSTRAINT uq_accounts_email UNIQUE (email)
);

-- 4. Asignación de Roles por Escuela
CREATE TABLE IF NOT EXISTS app.account_roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    role VARCHAR(20) NOT NULL,
    valid_from DATE NOT NULL,
    valid_to DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_role_enum CHECK (role IN ('ADMIN', 'TEACHER', 'CONTROL_STAFF', 'GUARDIAN')),
    CONSTRAINT chk_role_dates CHECK (valid_to IS NULL OR valid_from <= valid_to)
);

-- 5. Concesiones Explícitas de Ámbito (Grants)
CREATE TABLE IF NOT EXISTS app.scope_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
    permission VARCHAR(50) NOT NULL,
    scope_type VARCHAR(20) NOT NULL,
    scope_id UUID,
    valid_from DATE NOT NULL,
    valid_to DATE,
    granted_by UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_grant_scope_type CHECK (scope_type IN ('SCHOOL', 'SECTION', 'GATE_SHIFT')),
    CONSTRAINT chk_grant_dates CHECK (valid_to IS NULL OR valid_from <= valid_to)
);

-- 6. Eventos de Auditoría (Append-Only)
CREATE TABLE IF NOT EXISTS app.audit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES app.schools(id) ON DELETE RESTRICT,
    actor_id UUID REFERENCES app.accounts(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    object_type VARCHAR(50) NOT NULL,
    object_id VARCHAR(100),
    correlation_id VARCHAR(64),
    reason TEXT,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seguridad, permisos y aislamiento
REVOKE ALL ON SCHEMA app FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA app FROM PUBLIC;

GRANT USAGE ON SCHEMA app TO asistencia_migrator, asistencia_app;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA app TO asistencia_migrator;

-- Permisos DML mínimos para la aplicación
GRANT SELECT, INSERT, UPDATE, DELETE ON app.schools TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.academic_years TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.accounts TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.account_roles TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.scope_grants TO asistencia_app;

-- Auditoría es estrictamente append-only para la app (NO UPDATE, NO DELETE)
GRANT SELECT, INSERT ON app.audit_events TO asistencia_app;
GRANT SELECT ON app.schema_migrations TO asistencia_app;
