-- Rollback migración 019: Credenciales y Carnets QR Opacos
DROP TABLE IF EXISTS app.student_qr_credentials CASCADE;
