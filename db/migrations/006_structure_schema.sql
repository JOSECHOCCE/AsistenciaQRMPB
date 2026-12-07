-- Migración 006: Estructura escolar anual, niveles, grados, turnos, secciones, aulas físicas y puertas
-- Conforme a RF-SCH-01, RF-SCH-02, T-SCH-01 y docs/12_modelo_de_datos_y_transacciones.md

-- 1. Actualización de escuelas y años académicos existentes
ALTER TABLE app.schools
ADD COLUMN IF NOT EXISTS support_contact VARCHAR(250) NOT NULL DEFAULT 'soporte@colegio.edu.pe';

-- Ajustar restricción de status en academic_years para soportar DRAFT, OPEN, CLOSED
ALTER TABLE app.academic_years DROP CONSTRAINT IF EXISTS chk_academic_status;
ALTER TABLE app.academic_years ADD CONSTRAINT chk_academic_status 
  CHECK (status IN ('DRAFT', 'OPEN', 'ACTIVE', 'INACTIVE', 'CLOSED'));

ALTER TABLE app.academic_years DROP CONSTRAINT IF EXISTS uq_academic_years_school_name;
ALTER TABLE app.academic_years ADD CONSTRAINT uq_academic_years_school_name 
  UNIQUE (school_id, name);

-- 2. Niveles educativos (Primaria, Secundaria)
CREATE TABLE IF NOT EXISTS app.levels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    code VARCHAR(50) NOT NULL,
    name VARCHAR(100) NOT NULL,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_levels_school_code UNIQUE (school_id, code)
);

-- 3. Grados académicos por nivel (1.° a 6.° Primaria, 1.° a 5.° Secundaria)
CREATE TABLE IF NOT EXISTS app.grades (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    level_id UUID NOT NULL REFERENCES app.levels(id) ON DELETE RESTRICT,
    code VARCHAR(50) NOT NULL,
    name VARCHAR(100) NOT NULL,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_grades_level_code UNIQUE (level_id, code)
);

-- 4. Turnos escolares por nivel (Mañana para Primaria, Tarde para Secundaria)
CREATE TABLE IF NOT EXISTS app.shifts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    level_id UUID NOT NULL REFERENCES app.levels(id) ON DELETE RESTRICT,
    code VARCHAR(50) NOT NULL,
    name VARCHAR(100) NOT NULL,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_shifts_level_code UNIQUE (level_id, code)
);

-- 5. Secciones anuales (Grupo académico real: Año + Grado + Turno + Nombre/Letra)
CREATE TABLE IF NOT EXISTS app.sections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    academic_year_id UUID NOT NULL REFERENCES app.academic_years(id) ON DELETE RESTRICT,
    grade_id UUID NOT NULL REFERENCES app.grades(id) ON DELETE RESTRICT,
    shift_id UUID NOT NULL REFERENCES app.shifts(id) ON DELETE RESTRICT,
    name VARCHAR(50) NOT NULL,
    code VARCHAR(50),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_sections_year_grade_name UNIQUE (academic_year_id, grade_id, name)
);

-- 6. Aulas físicas (Espacios de cuatro paredes, sin padrón propio)
CREATE TABLE IF NOT EXISTS app.physical_rooms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    code VARCHAR(50) NOT NULL,
    name VARCHAR(100) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_rooms_school_code UNIQUE (school_id, code)
);

-- 7. Puntos de ingreso en puerta (Portones, molinetes)
CREATE TABLE IF NOT EXISTS app.gate_points (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    code VARCHAR(50) NOT NULL,
    name VARCHAR(100) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_gate_points_school_code UNIQUE (school_id, code)
);

-- Permisos de base de datos
GRANT ALL PRIVILEGES ON app.levels TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.grades TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.shifts TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.sections TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.physical_rooms TO asistencia_migrator;
GRANT ALL PRIVILEGES ON app.gate_points TO asistencia_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON app.levels TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.grades TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.shifts TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.sections TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.physical_rooms TO asistencia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.gate_points TO asistencia_app;
