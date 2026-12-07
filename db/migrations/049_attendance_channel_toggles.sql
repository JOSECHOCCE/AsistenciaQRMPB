-- Migración 049: Interruptores institucionales independientes de Puerta y Aula (DEC-20 / ADR-17)

ALTER TABLE app.schools
    ADD COLUMN IF NOT EXISTS gate_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS class_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE app.schools
    DROP CONSTRAINT IF EXISTS chk_schools_at_least_one_channel,
    ADD CONSTRAINT chk_schools_at_least_one_channel CHECK (gate_enabled OR class_enabled);
