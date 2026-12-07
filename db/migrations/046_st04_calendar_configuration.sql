-- ST04 configuration proposals are independent of attendance records.
CREATE TABLE app.calendar_configuration_revisions (
  school_id uuid PRIMARY KEY REFERENCES app.schools(id),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE app.calendar_configuration_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES app.schools(id),
  academic_year_id uuid NOT NULL REFERENCES app.academic_years(id),
  actor_id uuid NOT NULL REFERENCES app.accounts(id),
  expected_revision integer NOT NULL,
  input jsonb NOT NULL,
  before_state jsonb NOT NULL,
  impact jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  committed_at timestamptz,
  result jsonb
);
CREATE INDEX calendar_configuration_proposals_school ON app.calendar_configuration_proposals(school_id,created_at DESC);
GRANT ALL ON app.calendar_configuration_revisions,app.calendar_configuration_proposals TO asistencia_migrator;
GRANT SELECT,INSERT,UPDATE ON app.calendar_configuration_revisions,app.calendar_configuration_proposals TO asistencia_app;

-- Verified national holidays only. Keep existing institutional definitions intact.
INSERT INTO app.calendar_days(school_id,academic_year_id,date,is_school_day,day_type,description)
SELECT y.school_id,y.id,h.day::date,false,'HOLIDAY',h.name
FROM app.academic_years y CROSS JOIN (VALUES
 ('2026-01-01','Año Nuevo'),('2026-04-02','Jueves Santo'),('2026-04-03','Viernes Santo'),
 ('2026-05-01','Día del Trabajo'),('2026-06-07','Batalla de Arica y Día de la Bandera'),
 ('2026-06-29','San Pedro y San Pablo'),('2026-07-23','Día de la Fuerza Aérea del Perú'),
 ('2026-07-28','Fiestas Patrias'),('2026-07-29','Fiestas Patrias'),('2026-08-06','Batalla de Junín'),
 ('2026-08-30','Santa Rosa de Lima'),('2026-10-08','Combate de Angamos'),
 ('2026-11-01','Día de Todos los Santos'),('2026-12-08','Inmaculada Concepción'),
 ('2026-12-09','Batalla de Ayacucho'),('2026-12-25','Navidad')
) h(day,name) WHERE h.day::date BETWEEN y.start_date AND y.end_date
ON CONFLICT(school_id,academic_year_id,date) DO NOTHING;
