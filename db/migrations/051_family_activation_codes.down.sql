-- Reversión 051: retirar tabla de códigos QR familiares (ST-10 / DEC-23)
DROP INDEX IF EXISTS app.idx_family_codes_student_pending;
DROP TABLE IF EXISTS app.family_activation_codes;
