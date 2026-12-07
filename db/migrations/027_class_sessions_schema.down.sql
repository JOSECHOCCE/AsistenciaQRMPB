-- Rollback Migración 027: Control de Asistencia en Aula

DROP TABLE IF EXISTS app.class_roster CASCADE;
DROP TABLE IF EXISTS app.class_sessions CASCADE;
