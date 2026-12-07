-- Migración 023: Vistas Previas de Escaneo (Scan Previews) para Control de Ingreso y Aula
-- Conforme a RF-GAT-03, T-GAT-03, docs/05 y docs/12_modelo_de_datos_y_transacciones.md

CREATE TABLE IF NOT EXISTS app.scan_previews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    scan_context_id UUID NOT NULL REFERENCES app.scan_contexts(id) ON DELETE CASCADE,
    context VARCHAR(20) NOT NULL DEFAULT 'GATE',
    target_id UUID NOT NULL,
    student_id UUID NOT NULL REFERENCES app.students(id) ON DELETE RESTRICT,
    credential_id UUID REFERENCES app.student_qr_credentials(id) ON DELETE SET NULL,
    credential_version INT,
    method VARCHAR(20) NOT NULL DEFAULT 'QR',
    manual_reason TEXT,
    observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    punctuality_mode VARCHAR(20) NOT NULL DEFAULT 'AT_ARRIVAL',
    suggested_punctuality VARCHAR(20) NOT NULL DEFAULT 'UNDETERMINED',
    state VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    ownership_version INT NOT NULL DEFAULT 1,
    result_id UUID,
    version INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_scan_preview_context CHECK (context IN ('GATE', 'CLASS')),
    CONSTRAINT chk_scan_preview_method CHECK (method IN ('QR', 'MANUAL')),
    CONSTRAINT chk_scan_preview_state CHECK (state IN ('PENDING', 'CONSUMED', 'CANCELLED', 'EXPIRED')),
    CONSTRAINT chk_scan_preview_punctuality_mode CHECK (punctuality_mode IN ('AT_ARRIVAL', 'ROLL_CALL')),
    CONSTRAINT chk_scan_preview_suggested_punctuality CHECK (suggested_punctuality IN ('ON_TIME', 'LATE', 'UNDETERMINED')),
    CONSTRAINT chk_scan_preview_ttl CHECK (expires_at >= observed_at)
);

-- Índices para búsqueda rápida por contexto, estudiante y caducidad de previews
CREATE INDEX IF NOT EXISTS idx_scan_previews_context_state 
    ON app.scan_previews (scan_context_id, state);

CREATE INDEX IF NOT EXISTS idx_scan_previews_student_date 
    ON app.scan_previews (student_id, observed_at);

CREATE INDEX IF NOT EXISTS idx_scan_previews_expires 
    ON app.scan_previews (state, expires_at) 
    WHERE state = 'PENDING';

GRANT ALL PRIVILEGES ON app.scan_previews TO asistencia_migrator;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.scan_previews TO asistencia_app;
