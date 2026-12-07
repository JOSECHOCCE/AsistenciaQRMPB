DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'asistencia_migrator') THEN
        CREATE ROLE asistencia_migrator WITH LOGIN PASSWORD 'migrator_pass_local_dev';
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'asistencia_app') THEN
        CREATE ROLE asistencia_app WITH LOGIN PASSWORD 'app_pass_local_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
END $$;

GRANT ALL PRIVILEGES ON DATABASE asistencia_escolar_v3 TO asistencia_migrator;
GRANT CONNECT ON DATABASE asistencia_escolar_v3 TO asistencia_app;
