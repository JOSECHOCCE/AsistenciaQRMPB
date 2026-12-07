const fixedNationalHolidays = {
  '01-01': 'Año Nuevo',
  '05-01': 'Día del Trabajo',
  '06-07': 'Batalla de Arica y Día de la Bandera',
  '06-29': 'San Pedro y San Pablo',
  '07-23': 'Día de la Fuerza Aérea del Perú',
  '07-28': 'Fiestas Patrias',
  '07-29': 'Fiestas Patrias',
  '08-06': 'Batalla de Junín',
  '08-30': 'Santa Rosa de Lima',
  '10-08': 'Combate de Angamos',
  '11-01': 'Día de Todos los Santos',
  '12-08': 'Inmaculada Concepción',
  '12-09': 'Batalla de Ayacucho',
  '12-25': 'Navidad',
};

function fixedDatesForYear(year: number) {
  return Object.fromEntries(Object.entries(fixedNationalHolidays)
    .map(([date, name]) => [year + '-' + date, name]));
}

/** National holidays verified for the two supported calendar years.
 * https://www.gob.pe/feriados
 * https://elperuano.pe/noticia/291141-semana-santa-2026-en-peru-cuando-sera-el-proximo-fin-de-semana-largo
 * https://www.usccb.org/resources/2027cal.pdf
 */
export const PERU_NATIONAL_HOLIDAYS: Readonly<Record<string, string>> = {
  ...fixedDatesForYear(2026),
  '2026-04-02': 'Jueves Santo',
  '2026-04-03': 'Viernes Santo',
  ...fixedDatesForYear(2027),
  '2027-03-25': 'Jueves Santo',
  '2027-03-26': 'Viernes Santo',
};
