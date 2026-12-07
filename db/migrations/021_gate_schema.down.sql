-- Rollback Migración 021: Control de Ingreso y Puerta

DROP TABLE IF EXISTS app.gate_expected CASCADE;
DROP TABLE IF EXISTS app.gate_days CASCADE;
DROP TABLE IF EXISTS app.exemptions CASCADE;
DROP TABLE IF EXISTS app.gate_points CASCADE;
