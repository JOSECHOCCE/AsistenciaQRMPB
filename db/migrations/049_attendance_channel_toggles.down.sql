-- Rollback Migración 049: Interruptores institucionales independientes de Puerta y Aula

ALTER TABLE app.schools
    DROP CONSTRAINT IF EXISTS chk_schools_at_least_one_channel,
    DROP COLUMN IF EXISTS gate_enabled,
    DROP COLUMN IF EXISTS class_enabled;
