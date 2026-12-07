CREATE TABLE app.classroom_windows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES app.schools(id) ON DELETE RESTRICT,
    shift_id UUID NOT NULL REFERENCES app.shifts(id) ON DELETE RESTRICT,
    effective_from DATE NOT NULL,
    open_time TIME NOT NULL,
    close_time TIME NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (open_time < close_time AND close_time < TIME '24:00'),
    UNIQUE (school_id, shift_id, effective_from, version)
);

ALTER TABLE app.class_sessions ADD COLUMN attendance_ends_at TIMESTAMPTZ;

GRANT SELECT, INSERT ON app.classroom_windows TO asistencia_app;
