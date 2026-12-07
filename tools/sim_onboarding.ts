import nextEnv from '@next/env';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildZip, colLetter, escapeXml } from '../src/server/utils/xlsx_zip.js';
import sharp from 'sharp';
import type { RoleEnum } from '../src/server/contracts/dtos/auth.js';

if (process.argv.includes('--help')) {
  console.log([
    'sim_onboarding.ts — Simulación local desde cero (0 datos iniciales + Excels sintéticos + historial anual opcional)',
    '  npm run sim:init             Crea colegio vacío (1 Puerta Principal, Primaria Mañana y Secundaria Tarde, 0 alumnos/familias/secciones) y genera los 2 archivos .xlsx en scratch/excels-prueba/',
    '  npm run sim:init -- --reset  Limpia y reinicia el colegio de simulación desde cero',
    '  npm run sim:code             Imprime el código MFA (6 dígitos) vigente del Administrador de simulación',
    '  npm run sim:history          (Ejecutar DESPUÉS de subir los Excel) Genera QR, avatares sintéticos, acceso del apoderado principal e historial de asistencia desde marzo hasta ayer (deja HOY libre)',
  ].join('\n'));
  process.exit(0);
}

nextEnv.loadEnvConfig(process.cwd(), true, { info() {}, error() {} });
if (process.env.NODE_ENV === 'production') {
  throw new Error('La simulación local solo está permitida en entorno de desarrollo.');
}

const { getAppPool } = await import('../src/server/db/pool.js');
const { AuthService } = await import('../src/server/auth/auth_service.js');
const { CredentialService } = await import('../src/server/credentials/credential_service.js');
const { SupervisionService } = await import('../src/server/supervision/supervision_service.js');
const { SystemClock } = await import('../src/server/utils/clock.js');
const { cleanSchoolData } = await import('../tests/helpers/clean_school.js');

const pool = getAppPool();
let databaseHost: string | undefined;
try {
  databaseHost = pool.options.connectionString
    ? new URL(pool.options.connectionString).hostname
    : pool.options.host;
} catch {
  // fail closed
}
if (!databaseHost || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(databaseHost)) {
  throw new Error('La simulación local exige PostgreSQL en localhost / 127.0.0.1.');
}

const clock = new SystemClock();
const authService = new AuthService(pool, clock);
const credentialService = new CredentialService(pool, clock, authService);
const supervisionService = new SupervisionService(pool, clock, authService);

const scratchDir = join(process.cwd(), 'scratch');
const excelsDir = join(scratchDir, 'excels-prueba');
const stateFile = join(scratchDir, 'sim-onboarding-access.json');

interface SimState {
  marker: string;
  schoolId: string;
  schoolName: string;
  academicYearId: string;
  gatePointId: string;
  primariaLevelId: string;
  secundariaLevelId: string;
  mananaShiftId: string;
  tardeShiftId: string;
  mananaScheduleId: string;
  tardeScheduleId: string;
  password: string;
  adminTotpSecret?: string;
  accounts: Array<{ id: string; role: RoleEnum; label: string; email: string }>;
  guardianPortalEmail: string;
}

// ---------------------------------------------------------------------------
// Generador minimalista de archivos .xlsx válidos (OOXML sin macros/fórmulas)
// ---------------------------------------------------------------------------
function buildXlsxBuffer(sheetName: string, headers: string[], rows: string[][]): Buffer {
  const sharedStrings: string[] = [];
  const sharedIndex = new Map<string, number>();

  const getSharedIdx = (text: string): number => {
    const existing = sharedIndex.get(text);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(text);
    sharedIndex.set(text, idx);
    return idx;
  };

  const allRows = [headers, ...rows];
  const rowXmlParts: string[] = [];

  for (let r = 0; r < allRows.length; r++) {
    const rowNum = r + 1;
    const cells: string[] = [];
    const values = allRows[r];
    for (let c = 0; c < headers.length; c++) {
      const val = String(values[c] ?? '');
      if (!val) continue;
      const ref = `${colLetter(c)}${rowNum}`;
      const sIdx = getSharedIdx(val);
      cells.push(`<c r="${ref}" t="s"><v>${sIdx}</v></c>`);
    }
    rowXmlParts.push(`<row r="${rowNum}">${cells.join('')}</row>`);
  }

  const sharedStringsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">` +
    sharedStrings.map((s) => `<si><t xml:space="preserve">${escapeXml(s)}</t></si>`).join('') +
    `</sst>`;

  const worksheetXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${rowXmlParts.join('')}</sheetData>` +
    `</worksheet>`;

  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
    `</workbook>`;

  const workbookRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
    `</Relationships>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
    `</Types>`;

  return buildZip([
    { name: '[Content_Types].xml', content: Buffer.from(contentTypesXml, 'utf8') },
    { name: '_rels/.rels', content: Buffer.from(rootRelsXml, 'utf8') },
    { name: 'xl/workbook.xml', content: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', content: Buffer.from(workbookRelsXml, 'utf8') },
    { name: 'xl/sharedStrings.xml', content: Buffer.from(sharedStringsXml, 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', content: Buffer.from(worksheetXml, 'utf8') },
  ]);
}

// ---------------------------------------------------------------------------
// Dataset sintético 100 % ficticio (60 estudiantes en 6 secciones + familias)
// ---------------------------------------------------------------------------
const GIVEN_NAMES = [
  'Mateo', 'Valentina', 'Santiago', 'Camila', 'Sebastián', 'Lucía', 'Thiago', 'Sofía', 'Diego', 'Valeria',
  'Gael', 'Mariana', 'Nicolás', 'Ariana', 'Joaquín', 'Antonella', 'Matías', 'Fernanda', 'Adrián', 'Gabriela',
  'Lucas', 'Daniela', 'Emilio', 'Isabella', 'Bruno', 'Ximena', 'Leonardo', 'Andrea', 'Rodrigo', 'Paula',
  'Alonso', 'Alessia', 'Fabián', 'Romina', 'Renato', 'Fabiana', 'Esteban', 'Bianca', 'Ignacio', 'Jimena',
  'César', 'Milagros', 'Samuel', 'Natalia', 'Cristóbal', 'Alejandra', 'Tomás', 'Carolina', 'Rafael', 'Katia',
  'Andrés', 'Fiorella', 'Franco', 'Micaela', 'Ángel', 'Noelia', 'Piero', 'Brenda', 'Martín', 'Elena',
];

const LAST_NAMES_A = [
  'Quispe', 'Rojas', 'Flores', 'Paredes', 'Vargas', 'Salazar', 'Mendoza', 'Castillo', 'Torres', 'Chávez',
  'Huamán', 'Ramos', 'Gutiérrez', 'Díaz', 'Silva', 'Navarro', 'Medina', 'Cruz', 'Herrera', 'Morales',
  'Aguilar', 'Ortega', 'Delgado', 'Vega', 'Campos', 'Cárdenas', 'Peña', 'Fuentes', 'Ríos', 'Cabrera',
];

const LAST_NAMES_B = [
  'Huamán', 'Sánchez', 'Lozano', 'Cano', 'Alvarado', 'Pinto', 'Gómez', 'Romero', 'Espinoza', 'Benítez',
  'Cornejo', 'Palacios', 'Córdova', 'Luján', 'Bautista', 'Serrano', 'Peralta', 'Escobar', 'Zavala', 'Solís',
  'Guzmán', 'Molina', 'Acosta', 'Ibarra', 'Reyes', 'Ponce', 'Linares', 'Montoya', 'Suárez', 'Mejía',
];

const GUARDIAN_FIRST_NAMES = [
  'Rosa Elena', 'Carlos Alberto', 'María Teresa', 'Jorge Luis', 'Patricia', 'Luis Miguel', 'Carmen Rosa', 'José Antonio',
  'Ana María', 'Miguel Ángel', 'Verónica', 'Fernando', 'Liliana', 'Ricardo', 'Silvia', 'César Augusto',
  'Mónica', 'Héctor', 'Claudia', 'Raúl', 'Beatriz', 'Óscar', 'Susana', 'Eduardo',
  'Milagros', 'Julio César', 'Roxana', 'Alberto', 'Yolanda', 'Marco Antonio', 'Rocío', 'David',
  'Giovanna', 'Pedro Pablo', 'Sandra', 'Víctor Hugo', 'Martha', 'Walter', 'Karina', 'Arturo',
  'Nelly', 'Enrique', 'Cecilia', 'Hugo', 'Gladys', 'Manuel', 'Miriam', 'Guillermo',
  'Norma', 'Roberto', 'Julia', 'Sergio',
];

interface SyntheticStudentRow {
  code: string;
  givenNames: string;
  familyNames: string;
  dni: string;
  rawLevel: string;
  rawGrade: string;
  rawSection: string;
  rawShift: string;
  note: string;
  groupKey: string;
}

function buildSyntheticExcelData(): {
  studentHeaders: string[];
  studentRows: string[][];
  familyHeaders: string[];
  familyRows: string[][];
} {
  // 6 grupos (10 alumnos cada uno = 60 válidos) con variantes peruanas mezcladas a propósito
  const sectionSpecs: Array<{
    groupKey: string;
    variants: Array<[string, string, string, string]>;
  }> = [
    {
      groupKey: 'PRI-1A',
      variants: [
        ['Primaria', '1ro', 'A', 'Mañana'],
        ['Prim.', '1°', 'Sección A', 'AM'],
        ['Educación Primaria', 'Primero', '1A', 'Turno Mañana'],
        ['PRIMARIA', '1.°', 'Aula A', ''],
      ],
    },
    {
      groupKey: 'PRI-3A',
      variants: [
        ['Primaria', '3ro', 'A', 'Mañana'],
        ['Prim.', '3°', 'Sección A', 'AM'],
        ['Educación Primaria', 'Tercero', '3A', 'Turno Mañana'],
        ['PRIMARIA', '3.° Grado', 'Secc. A', ''],
      ],
    },
    {
      groupKey: 'PRI-6A',
      variants: [
        ['Primaria', '6to', 'A', 'Mañana'],
        ['Prim.', '6°', 'Sección A', 'AM'],
        ['Educación Primaria', 'Sexto', '6A', 'Mañana'],
      ],
    },
    {
      groupKey: 'SEC-1B',
      variants: [
        ['Secundaria', '1ro', 'B', 'Tarde'],
        ['Sec.', '1°', 'Sección B', 'PM'],
        ['Educación Secundaria', 'Primero', '1B', 'Turno Tarde'],
        ['SECUNDARIA', '1.°', 'Aula B', ''],
      ],
    },
    {
      groupKey: 'SEC-3B',
      variants: [
        ['Secundaria', '3ro', 'B', 'Tarde'],
        ['Sec.', '3°', 'Sección B', 'PM'],
        ['Educación Secundaria', 'Tercero', '3B', 'Tarde'],
      ],
    },
    {
      groupKey: 'SEC-5A',
      variants: [
        ['Secundaria', '5to', 'A', 'Tarde'],
        ['Sec.', '5°', 'Sección A', 'PM'],
        ['Educación Secundaria', 'Quinto', '5A', 'Turno Tarde'],
      ],
    },
  ];

  const students: SyntheticStudentRow[] = [];

  for (let s = 0; s < sectionSpecs.length; s++) {
    const spec = sectionSpecs[s];
    for (let j = 0; j < 10; j++) {
      const idx = s * 10 + j;
      const code = `SIM-2026-${String(idx + 1).padStart(3, '0')}`;
      const dni = `9001${String(idx + 1).padStart(4, '0')}`;
      const [rawLevel, rawGrade, rawSection, rawShift] = spec.variants[j % spec.variants.length];

      // Familia #1 (hermanos en Primaria 3.° A y Secundaria 1.° B): idx 10 y idx 30
      let familyNames: string;
      if (idx === 10 || idx === 30) {
        familyNames = 'Quispe Huamán';
      } else if (idx === 1 || idx === 21) {
        familyNames = 'Rojas Paredes';
      } else if (idx === 2 || idx === 42) {
        familyNames = 'Flores Mendoza';
      } else if (idx === 3 || idx === 13 || idx === 33) {
        familyNames = 'Vargas Salazar';
      } else if (idx === 4 || idx === 54) {
        familyNames = 'Castillo Torres';
      } else if (idx === 5 || idx === 25) {
        familyNames = 'Chávez Díaz';
      } else if (idx === 6 || idx === 46) {
        familyNames = 'Navarro Medina';
      } else if (idx === 7 || idx === 37) {
        familyNames = 'Herrera Morales';
      } else {
        familyNames = `${LAST_NAMES_A[idx % LAST_NAMES_A.length]} ${LAST_NAMES_B[(idx * 7 + 3) % LAST_NAMES_B.length]}`;
      }

      students.push({
        code,
        givenNames: GIVEN_NAMES[idx],
        familyNames,
        dni,
        rawLevel,
        rawGrade,
        rawSection,
        rawShift,
        note: idx % 5 === 0 ? 'Ratificación 2026' : '',
        groupKey: spec.groupKey,
      });
    }
  }

  // Encabezados deliberadamente distintos a los estándar para probar el mapeo manual en ST-07
  const studentHeaders = [
    'Cod. Matrícula',
    'Nombre del Escolar',
    'Apellidos Completos',
    'Nro. Doc.',
    'Nivel Educ.',
    'Grado Escolar',
    'Aula / Letra',
    'Turno Escolar',
    'Observaciones',
  ];

  const studentRows: string[][] = students.map((st) => [
    st.code,
    st.givenNames,
    st.familyNames,
    st.dni,
    st.rawLevel,
    st.rawGrade,
    st.rawSection,
    st.rawShift,
    st.note,
  ]);

  // 2 filas con error intencional para demostrar rechazo limpio sin crear secciones basura
  studentRows.push([
    'SIM-ERR-01',
    'Prueba',
    'Grado Mal Escrito',
    '90099901',
    'Primaria',
    'Tercro',
    'A',
    'Mañana',
    'Fila con error de tipeo a propósito',
  ]);
  studentRows.push([
    'SIM-ERR-02',
    'Prueba',
    'Documento Repetido',
    students[0].dni,
    'Primaria',
    '1ro',
    'A',
    'Mañana',
    'DNI repetido a propósito',
  ]);

  // Familias y apoderados: encabezados distintos para probar mapeo manual en ST-10
  const familyHeaders = [
    'Cod. Alumno',
    'Nombres del Familiar',
    'Apellidos del Familiar',
    'Nro. Móvil',
    'E-mail',
    'Doc. Identidad',
    'Vínculo Familiar',
    'Titular?',
  ];

  const familyGroups = new Map<string, {
    givenNames: string;
    familyNames: string;
    phone: string;
    email: string;
    dni: string;
    relationship: string;
  }>();

  // Apoderado principal de prueba con 2 hermanos (Primaria 3.° A Mañana + Secundaria 1.° B Tarde)
  familyGroups.set('Quispe Huamán', {
    givenNames: 'Rosa Elena',
    familyNames: 'Quispe Huamán',
    phone: '+51 987654321',
    email: 'apoderado.sim@colegio-demo.test',
    dni: '40112233',
    relationship: 'Madre',
  });

  let familySeq = 1;
  const familyRows: string[][] = [];

  for (let i = 0; i < students.length; i++) {
    const st = students[i];
    let fam = familyGroups.get(st.familyNames);
    if (!fam) {
      const fIdx = familySeq++;
      const gName = GUARDIAN_FIRST_NAMES[fIdx % GUARDIAN_FIRST_NAMES.length];
      const usePlus51 = fIdx % 3 === 0;
      const nineDigits = `9${String(41000000 + fIdx * 137).slice(0, 8)}`;
      const email = fIdx % 4 === 0 ? '' : `familia${fIdx}@correo-demo.test`;
      fam = {
        givenNames: gName,
        familyNames: st.familyNames,
        phone: usePlus51 ? `+51 ${nineDigits}` : nineDigits,
        email,
        dni: `40${String(200000 + fIdx * 19).slice(0, 6)}`,
        relationship: fIdx % 2 === 0 ? 'Madre' : 'Padre',
      };
      familyGroups.set(st.familyNames, fam);
    }

    familyRows.push([
      st.code,
      fam.givenNames,
      fam.familyNames,
      fam.phone,
      fam.email,
      fam.dni,
      fam.relationship,
      'Sí',
    ]);
  }

  // 1 fila con error intencional en Familias (código inexistente)
  familyRows.push([
    'SIM-NOEXISTE-99',
    'Familiar',
    'Alumno Inexistente',
    '999111222',
    'error@correo-demo.test',
    '40999999',
    'Apoderado',
    'Sí',
  ]);

  return { studentHeaders, studentRows, familyHeaders, familyRows };
}

async function generateSyntheticAvatarPng(initials: string, seedIndex: number): Promise<Buffer> {
  const palettes = [
    ['#1D4ED8', '#DBEAFE'],
    ['#0F766E', '#CCFBF1'],
    ['#7C3AED', '#EDE9FE'],
    ['#B45309', '#FEF3C7'],
    ['#BE123C', '#FFE4E6'],
    ['#0369A1', '#E0F2FE'],
  ];
  const [fg, bg] = palettes[seedIndex % palettes.length];
  const safeInit = escapeXml(initials.slice(0, 2).toUpperCase());
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">
    <rect width="240" height="240" rx="36" fill="${bg}"/>
    <circle cx="120" cy="92" r="44" fill="${fg}" opacity="0.16"/>
    <path d="M52 216c10-42 36-62 68-62s58 20 68 62" fill="${fg}" opacity="0.14"/>
    <text x="120" y="136" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="72" font-weight="700" fill="${fg}">${safeInit}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function readState(): Promise<SimState | null> {
  try {
    const raw = await readFile(stateFile, 'utf8');
    const parsed = JSON.parse(raw) as SimState;
    if (parsed.marker !== 'sim-onboarding-v1') return null;
    return parsed;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

async function writeState(state: SimState): Promise<void> {
  await mkdir(scratchDir, { recursive: true });
  await writeFile(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
}

async function generateExcels(): Promise<{ studentsPath: string; familiesPath: string }> {
  await mkdir(excelsDir, { recursive: true });
  const { studentHeaders, studentRows, familyHeaders, familyRows } = buildSyntheticExcelData();
  const studentsPath = join(excelsDir, '01_alumnos_colegio_2026.xlsx');
  const familiesPath = join(excelsDir, '02_familias_colegio_2026.xlsx');
  await writeFile(studentsPath, buildXlsxBuffer('Padron2026', studentHeaders, studentRows));
  await writeFile(familiesPath, buildXlsxBuffer('Familias2026', familyHeaders, familyRows));
  return { studentsPath, familiesPath };
}

// ---------------------------------------------------------------------------
// Modo --code: imprime código MFA actual del Administrador
// ---------------------------------------------------------------------------
if (process.argv.includes('--code')) {
  const state = await readState();
  if (!state?.adminTotpSecret) {
    throw new Error('Primero ejecuta npm run sim:init.');
  }
  console.log(authService.generateTotpCode(state.adminTotpSecret));
  await pool.end();
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Modo --init: crea colegio 100% vacío (0 alumnos, 0 familias, 0 secciones) + 2 Excels
// ---------------------------------------------------------------------------
if (process.argv.includes('--init')) {
  const reset = process.argv.includes('--reset');
  const existingState = await readState();

  if (existingState && !reset) {
    const check = await pool.query(`SELECT id FROM app.schools WHERE id = $1`, [existingState.schoolId]);
    if (check.rows.length > 0) {
      const files = await generateExcels();
      console.log(JSON.stringify({
        status: 'ALREADY_INITIALIZED',
        hint: 'Usa "npm run sim:init -- --reset" si quieres borrar todo y empezar de cero.',
        schoolName: existingState.schoolName,
        schoolId: existingState.schoolId,
        password: existingState.password,
        accounts: existingState.accounts.map(({ role, email, label }) => ({ role, email, label })),
        adminMfaCommand: 'npm run sim:code',
        excelFiles: files,
      }, null, 2));
      await pool.end();
      process.exit(0);
    }
  }

  // Si existe colegio previo de simulación, limpiarlo antes de recrear
  const simEmails = [
    'admin.sim@colegio-demo.test',
    'puerta.sim@colegio-demo.test',
    'docente1.sim@colegio-demo.test',
    'docente2.sim@colegio-demo.test',
    'apoderado.sim@colegio-demo.test',
  ];

  if (existingState) {
    await cleanSchoolData(pool, existingState.schoolId);
    await pool.query(`DELETE FROM app.calendar_configuration_revisions WHERE school_id = $1`, [existingState.schoolId]).catch(() => {});
  }

  // Limpiar cuentas previas de simulación (solo emails *.sim@colegio-demo.test)
  const prevAccs = await pool.query(`SELECT id FROM app.accounts WHERE email = ANY($1::text[])`, [simEmails]);
  if (prevAccs.rows.length > 0) {
    const ids = prevAccs.rows.map((r) => r.id);
    await pool.query(`DELETE FROM app.sessions WHERE account_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await pool.query(`DELETE FROM app.scope_grants WHERE account_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await pool.query(`DELETE FROM app.section_staff_assignments WHERE account_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await pool.query(`DELETE FROM app.account_roles WHERE account_id = ANY($1::uuid[])`, [ids]).catch(() => {});
    await pool.query(`DELETE FROM app.accounts WHERE id = ANY($1::uuid[])`, [ids]).catch(() => {});
  }

  const schoolId = existingState?.schoolId || randomUUID();
  const schoolName = 'I.E.P. María Parado de Bellido';
  const password = `SimColegio!2026-${randomBytes(3).toString('hex')}`;
  const hash = authService.hashPassword(password);

  const accounts: Array<{ id: string; role: RoleEnum; label: string; email: string; given: string; family: string }> = [
    { id: randomUUID(), role: 'ADMIN', label: 'Dirección / Administrador', email: 'admin.sim@colegio-demo.test', given: 'Patricia', family: 'Salazar Dirección' },
    { id: randomUUID(), role: 'CONTROL_STAFF', label: 'Control Puerta Principal', email: 'puerta.sim@colegio-demo.test', given: 'Jorge', family: 'Ramos Puerta' },
    { id: randomUUID(), role: 'TEACHER', label: 'Docente Primaria (Mañana)', email: 'docente1.sim@colegio-demo.test', given: 'Carmen', family: 'Torres Docente' },
    { id: randomUUID(), role: 'TEACHER', label: 'Docente Secundaria (Tarde)', email: 'docente2.sim@colegio-demo.test', given: 'Luis', family: 'Mendoza Docente' },
  ];

  const academicYearId = randomUUID();
  const primariaLevelId = randomUUID();
  const secundariaLevelId = randomUUID();
  const mananaShiftId = randomUUID();
  const tardeShiftId = randomUUID();
  const gatePointId = randomUUID();
  const mananaScheduleId = randomUUID();
  const tardeScheduleId = randomUUID();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `INSERT INTO app.schools (id, name, timezone, status, support_contact, gate_enabled, class_enabled, version)
       VALUES ($1, $2, 'America/Lima', 'ACTIVE', 'soporte@colegio-demo.test', TRUE, TRUE, 1)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = 'ACTIVE', gate_enabled = TRUE, class_enabled = TRUE`,
      [schoolId, schoolName]
    );

    for (const acc of accounts) {
      await client.query(
        `INSERT INTO app.accounts (id, auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash)
         VALUES ($1, 'LOCAL', $2, $2, $3, $4, TRUE, 1, $5)`,
        [acc.id, acc.email, acc.given, acc.family, hash]
      );
      await client.query(
        `INSERT INTO app.account_roles (account_id, school_id, role, valid_from, valid_to)
         VALUES ($1, $2, $3, '2026-01-01', '2026-12-31')`,
        [acc.id, schoolId, acc.role]
      );
    }

    // Año lectivo 2026 abierto
    await client.query(
      `INSERT INTO app.academic_years (id, school_id, name, start_date, end_date, status, version)
       VALUES ($1, $2, 'Año Lectivo 2026', '2026-03-02', '2026-12-18', 'OPEN', 1)`,
      [academicYearId, schoolId]
    );

    // Niveles y Turnos (0 grados, 0 secciones -> las creará el importador Excel!)
    await client.query(
      `INSERT INTO app.levels (id, school_id, code, name, version)
       VALUES ($1, $2, 'PRIMARIA', 'Primaria', 1),
              ($3, $2, 'SECUNDARIA', 'Secundaria', 1)`,
      [primariaLevelId, schoolId, secundariaLevelId]
    );

    await client.query(
      `INSERT INTO app.shifts (id, school_id, level_id, code, name, version)
       VALUES ($1, $2, $3, 'MANANA', 'Mañana', 1),
              ($4, $2, $5, 'TARDE', 'Tarde', 1)`,
      [mananaShiftId, schoolId, primariaLevelId, tardeShiftId, secundariaLevelId]
    );

    // Única puerta: Puerta Principal
    await client.query(
      `INSERT INTO app.gate_points (id, school_id, code, name, active, version)
       VALUES ($1, $2, 'P-01', 'Puerta Principal', TRUE, 1)`,
      [gatePointId, schoolId]
    );

    // Horarios de puerta configurados (Primaria Mañana 07:15-08:30 tardanza 07:45; Secundaria Tarde 12:45-14:00 tardanza 13:15)
    await client.query(
      `INSERT INTO app.schedules (id, school_id, context, scope_type, scope_id, effective_from, open_time, late_from, close_time, punctuality_mode, status, version)
       VALUES
         ($1, $2, 'GATE', 'SHIFT', $3, '2026-03-02', '07:15:00', '07:45:00', '08:30:00', 'AT_ARRIVAL', 'ACTIVE', 1),
         ($4, $2, 'GATE', 'SHIFT', $5, '2026-03-02', '12:45:00', '13:15:00', '14:00:00', 'AT_ARRIVAL', 'ACTIVE', 1)`,
      [mananaScheduleId, schoolId, mananaShiftId, tardeScheduleId, tardeShiftId]
    );

    // Feriados nacionales 2026 dentro del año escolar
    const holidays: Array<[string, string]> = [
      ['2026-04-02', 'Jueves Santo'],
      ['2026-04-03', 'Viernes Santo'],
      ['2026-05-01', 'Día del Trabajo'],
      ['2026-06-07', 'Batalla de Arica y Día de la Bandera'],
      ['2026-06-29', 'San Pedro y San Pablo'],
      ['2026-07-23', 'Día de la Fuerza Aérea del Perú'],
      ['2026-07-28', 'Fiestas Patrias'],
      ['2026-07-29', 'Fiestas Patrias'],
      ['2026-08-06', 'Batalla de Junín'],
      ['2026-08-30', 'Santa Rosa de Lima'],
      ['2026-10-08', 'Combate de Angamos'],
      ['2026-11-01', 'Día de Todos los Santos'],
      ['2026-12-08', 'Inmaculada Concepción'],
      ['2026-12-09', 'Batalla de Ayacucho'],
    ];
    for (const [day, name] of holidays) {
      await client.query(
        `INSERT INTO app.calendar_days (school_id, academic_year_id, date, is_school_day, day_type, description)
         VALUES ($1, $2, $3::date, FALSE, 'HOLIDAY', $4)
         ON CONFLICT (school_id, academic_year_id, date) DO NOTHING`,
        [schoolId, academicYearId, day, name]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  // Configurar MFA para el Administrador de simulación
  const admin = accounts[0];
  const login = await authService.login({ email: admin.email, password });
  const setup = await authService.setupMfa(login.sessionToken);
  const totpSecret = new URL(setup.provisioningUri).searchParams.get('secret')!;
  const codeNow = await authService.generateTotpCodeForEnrollment(setup.enrollmentId);
  await authService.verifyMfa(login.sessionToken, { code: codeNow });

  const state: SimState = {
    marker: 'sim-onboarding-v1',
    schoolId,
    schoolName,
    academicYearId,
    gatePointId,
    primariaLevelId,
    secundariaLevelId,
    mananaShiftId,
    tardeShiftId,
    mananaScheduleId,
    tardeScheduleId,
    password,
    adminTotpSecret: totpSecret,
    accounts: accounts.map(({ id, role, label, email }) => ({ id, role, label, email })),
    guardianPortalEmail: 'apoderado.sim@colegio-demo.test',
  };
  await writeState(state);

  const files = await generateExcels();

  console.log(JSON.stringify({
    status: 'INITIALIZED_EMPTY_SCHOOL',
    schoolName,
    schoolId,
    counts: { students: 0, families: 0, sections: 0, gatePoints: 1 },
    password,
    accounts: state.accounts.map(({ role, email, label }) => ({ role, email, label })),
    adminMfaCommand: 'npm run sim:code',
    excelFiles: files,
    nextStep: 'Inicia sesión como Administrador, sube 01_alumnos_colegio_2026.xlsx en Estudiantes -> Importar padrón y luego 02_familias_colegio_2026.xlsx en Familias -> Importar Excel. Cuando termines, corre "npm run sim:history" para llenar el historial desde marzo hasta ayer.',
  }, null, 2));

  await pool.end();
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Modo --history: ejecutar DESPUÉS de que el propietario subió los Excels!
// Genera QR, avatares sintéticos, acceso del apoderado principal e historial
// desde 2026-03-02 hasta ayer usando SOLO la Puerta Principal (deja HOY libre).
// ---------------------------------------------------------------------------
if (process.argv.includes('--history')) {
  const state = await readState();
  if (!state) {
    throw new Error('Primero ejecuta npm run sim:init y sube los archivos Excel en el navegador.');
  }

  const admin = state.accounts.find((a) => a.role === 'ADMIN')!;
  const gateStaff = state.accounts.find((a) => a.role === 'CONTROL_STAFF')!;
  const teachers = state.accounts.filter((a) => a.role === 'TEACHER');
  const teacher1 = teachers[0] || admin;
  const teacher2 = teachers[1] || teacher1;

  // 1. Leer estudiantes activos y matriculados que el propietario importó desde Excel
  const enrRes = await pool.query(
    `SELECT e.student_id, e.section_id, e.valid_from,
            st.code AS student_code, st.given_names, st.family_names,
            sec.name AS section_name, sec.shift_id,
            sh.code AS shift_code, sh.name AS shift_name,
            g.name AS grade_name, l.name AS level_name
     FROM app.enrollments e
     JOIN app.students st ON st.id = e.student_id AND st.status = 'ACTIVE'
     JOIN app.sections sec ON sec.id = e.section_id
     JOIN app.grades g ON g.id = sec.grade_id
     JOIN app.levels l ON l.id = g.level_id
     JOIN app.shifts sh ON sh.id = sec.shift_id
     WHERE e.school_id = $1 AND e.academic_year_id = $2 AND e.status = 'ACTIVE'
     ORDER BY sec.shift_id, sec.name, st.code`,
    [state.schoolId, state.academicYearId]
  );

  if (enrRes.rows.length === 0) {
    console.log(JSON.stringify({
      status: 'NO_STUDENTS_YET',
      message: 'Todavía no hay estudiantes importados en el colegio de simulación. Sube primero scratch/excels-prueba/01_alumnos_colegio_2026.xlsx desde la pantalla de Importar padrón y vuelve a ejecutar npm run sim:history.',
    }, null, 2));
    await pool.end();
    process.exit(0);
  }

  const enrolled = enrRes.rows;

  // 2. Emitir credenciales QR activas + avatares sintéticos PNG para todos los estudiantes que aún no tengan
  const qrSamples: Array<{ code: string; name: string; section: string; qrToken: string }> = [];
  const credMap = new Map<string, string>(); // student_id -> credential_id

  for (let i = 0; i < enrolled.length; i++) {
    const row = enrolled[i];
    const existingCred = await pool.query(
      `SELECT id FROM app.student_qr_credentials WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE' LIMIT 1`,
      [state.schoolId, row.student_id]
    );
    if (existingCred.rows.length > 0) {
      credMap.set(row.student_id, existingCred.rows[0].id);
    } else {
      const issued = await credentialService.issueCredential(admin.id, state.schoolId, {
        studentId: row.student_id,
      });
      credMap.set(row.student_id, issued.credentialId);
      if (qrSamples.length < 12) {
        qrSamples.push({
          code: row.student_code,
          name: `${row.given_names} ${row.family_names}`,
          section: `${row.level_name} ${row.section_name}`,
          qrToken: issued.token,
        });
      }
    }

    // Avatar sintético geométrico (sin rostros reales)
    const existingPhoto = await pool.query(
      `SELECT id FROM app.student_photos WHERE school_id = $1 AND student_id = $2 AND status = 'ACTIVE' LIMIT 1`,
      [state.schoolId, row.student_id]
    );
    if (existingPhoto.rows.length === 0) {
      const initials = `${String(row.given_names)[0] || 'E'}${String(row.family_names)[0] || 'S'}`;
      const pngBuf = await generateSyntheticAvatarPng(initials, i);
      const hashHex = createHash('sha256').update(pngBuf).digest('hex');
      await pool.query(
        `INSERT INTO app.student_photos (school_id, student_id, file_hash, mime_type, byte_size, image_data, thumbnail_data, status, version, created_by)
         VALUES ($1, $2, $3, 'image/png', $4, $5, $5, 'ACTIVE', 1, $6)`,
        [state.schoolId, row.student_id, hashHex, pngBuf.byteLength, pngBuf, admin.id]
      );
    }
  }

  if (qrSamples.length > 0) {
    await writeFile(
      join(scratchDir, 'sim-qr-tokens.txt'),
      qrSamples.map((q) => `${q.code} | ${q.name} | ${q.section} | QR: ${q.qrToken}`).join('\n') + '\n',
      { mode: 0o600 }
    );
  }

  // 3. Activar cuenta de Portal Familiar para el apoderado principal (el que tiene 2 hermanos en Mañana y Tarde)
  let guardianActivatedEmail: string | null = null;
  const targetGuardian = await pool.query(
    `SELECT id, given_names, family_names, email, account_id
     FROM app.guardians
     WHERE school_id = $1
     ORDER BY (LOWER(COALESCE(email, '')) = $2) DESC, created_at ASC
     LIMIT 1`,
    [state.schoolId, state.guardianPortalEmail]
  );

  if (targetGuardian.rows.length > 0) {
    const gRow = targetGuardian.rows[0];
    const portalEmail = state.guardianPortalEmail;
    const hash = authService.hashPassword(state.password);
    const accRes = await pool.query(
      `INSERT INTO app.accounts (auth_provider, auth_subject, email, given_names, family_names, active, session_epoch, password_hash)
       VALUES ('LOCAL', $1, $1, $2, $3, TRUE, 1, $4)
       ON CONFLICT (email) DO UPDATE SET active = TRUE, password_hash = EXCLUDED.password_hash
       RETURNING id`,
      [portalEmail, gRow.given_names, gRow.family_names, hash]
    );
    const guardAccId = accRes.rows[0].id;
    await pool.query(
      `INSERT INTO app.account_roles (account_id, school_id, role, valid_from, valid_to)
       VALUES ($1, $2, 'GUARDIAN', '2026-01-01', '2026-12-31')
       ON CONFLICT DO NOTHING`,
      [guardAccId, state.schoolId]
    );
    await pool.query(
      `UPDATE app.guardians SET account_id = $1, email = COALESCE(NULLIF(email, ''), $2) WHERE id = $3`,
      [guardAccId, portalEmail, gRow.id]
    );
    guardianActivatedEmail = portalEmail;
  }

  // 4. Crear 2 volantes QR familiares pendientes (para probar invalidar/regenerar en ST-10)
  const pendingFlyerStudents = enrolled.slice(0, 2);
  for (const st of pendingFlyerStudents) {
    const hasPending = await pool.query(
      `SELECT 1 FROM app.family_activation_codes
       WHERE school_id = $1 AND student_id = $2 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()
       LIMIT 1`,
      [state.schoolId, st.student_id]
    );
    if (hasPending.rows.length === 0) {
      const rawCode = `FAM-${randomBytes(4).toString('hex').toUpperCase()}`;
      const codeHash = createHash('sha256').update(rawCode).digest('hex');
      const hint = rawCode.slice(0, 8);
      await pool.query(
        `INSERT INTO app.family_activation_codes (school_id, student_id, code_hint, code_hash, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '14 days')`,
        [state.schoolId, st.student_id, hint, codeHash, admin.id]
      );
    }
  }

  // 5. Calcular todos los días lectivos desde 2026-03-02 hasta AYER (dejando HOY libre)
  const todayLima = clock.todaySchoolDay('America/Lima');
  const holidayRes = await pool.query(
    `SELECT date::text AS d FROM app.calendar_days WHERE school_id = $1 AND academic_year_id = $2 AND is_school_day = FALSE`,
    [state.schoolId, state.academicYearId]
  );
  const nonSchoolDays = new Set<string>(holidayRes.rows.map((r) => String(r.d).slice(0, 10)));

  const schoolDays: string[] = [];
  const startDate = new Date('2026-03-02T12:00:00Z');
  const yearEndCap = new Date('2026-12-19T00:00:00Z');
  const todayDate = new Date(`${todayLima}T12:00:00Z`);
  const endBound = todayDate < yearEndCap ? todayDate : yearEndCap;
  for (let d = new Date(startDate); d < endBound; d.setUTCDate(d.getUTCDate() + 1)) {
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const iso = d.toISOString().slice(0, 10);
    if (nonSchoolDays.has(iso)) continue;
    schoolDays.push(iso);
  }

  // Asegurar que las matrículas tengan valid_from <= '2026-03-02' para que los reportes históricos cubran desde marzo
  await pool.query(
    `UPDATE app.enrollments SET valid_from = '2026-03-02' WHERE school_id = $1 AND academic_year_id = $2 AND valid_from > '2026-03-02'`,
    [state.schoolId, state.academicYearId]
  );

  // Agrupar estudiantes por turno y sección
  const byShift = new Map<string, typeof enrolled>();
  const bySection = new Map<string, typeof enrolled>();
  for (const row of enrolled) {
    const shArr = byShift.get(row.shift_id) || [];
    shArr.push(row);
    byShift.set(row.shift_id, shArr);

    const secArr = bySection.get(row.section_id) || [];
    secArr.push(row);
    bySection.set(row.section_id, secArr);
  }

  // Generador determinista simple para distribución realista reproducible
  const hashScore = (dayIdx: number, stuIdx: number, salt: number): number => {
    return ((dayIdx * 73 + stuIdx * 37 + salt * 19 + dayIdx * stuIdx * 11) % 100 + 100) % 100;
  };

  const recentDiscrepancyDay = schoolDays[schoolDays.length - 1];
  const recentDiscrepancyDay2 = schoolDays[Math.max(0, schoolDays.length - 2)];

  const client = await pool.connect();
  let gateDaysInserted = 0;
  let gateEntriesInserted = 0;
  let classSessionsInserted = 0;
  let classResultsInserted = 0;

  try {
    await client.query('BEGIN');

    // Limpiar historial previo de esta escuela antes de regenerar (idempotente)
    await client.query(`DELETE FROM app.discrepancies WHERE school_id = $1`, [state.schoolId]);
    await client.query(`DELETE FROM app.corrections WHERE school_id = $1`, [state.schoolId]);
    await client.query(`DELETE FROM app.class_results WHERE school_id = $1`, [state.schoolId]);
    await client.query(`DELETE FROM app.class_roster WHERE school_id = $1`, [state.schoolId]);
    await client.query(`DELETE FROM app.class_sessions WHERE school_id = $1`, [state.schoolId]);
    await client.query(`DELETE FROM app.gate_entries WHERE school_id = $1`, [state.schoolId]);
    await client.query(`DELETE FROM app.gate_expected WHERE school_id = $1`, [state.schoolId]);
    await client.query(`DELETE FROM app.gate_days WHERE school_id = $1`, [state.schoolId]);

    for (let dIdx = 0; dIdx < schoolDays.length; dIdx++) {
      const day = schoolDays[dIdx];

      // A. Puerta por turno (usando SIEMPRE la única Puerta Principal)
      for (const [shiftId, shiftStudents] of byShift.entries()) {
        const isMorning = shiftId === state.mananaShiftId;
        const scheduleId = isMorning ? state.mananaScheduleId : state.tardeScheduleId;
        const openIso = `${day}T${isMorning ? '07:15:00' : '12:45:00'}-05:00`;
        const closeIso = `${day}T${isMorning ? '08:30:00' : '14:00:00'}-05:00`;

        const gdRes = await client.query(
          `INSERT INTO app.gate_days (school_id, school_day, shift_id, schedule_version_id, state, quality_status, opened_at, opened_by, closed_at, closed_by, version)
           VALUES ($1, $2::date, $3, $4, 'CLOSED', 'NORMAL', $5::timestamptz, $6, $7::timestamptz, $6, 2)
           RETURNING id`,
          [state.schoolId, day, shiftId, scheduleId, openIso, gateStaff.id, closeIso]
        );
        const gateDayId = gdRes.rows[0].id;
        gateDaysInserted++;

        // Batch insert gate_expected
        const expVals: string[] = [];
        const expParams: any[] = [];
        let ep = 1;

        const entVals: string[] = [];
        const entParams: any[] = [];
        let np = 1;

        for (let sIdx = 0; sIdx < shiftStudents.length; sIdx++) {
          const st = shiftStudents[sIdx];
          expVals.push(`($${ep++}, $${ep++}, $${ep++}, $${ep++}, $${ep++}::jsonb, FALSE)`);
          expParams.push(
            gateDayId,
            state.schoolId,
            st.student_id,
            st.section_id,
            JSON.stringify({ code: st.student_code, section: st.section_name })
          );

          // Escenarios controlados en los últimos 2 días para discrepancias reales
          const forceNoEntryPresent = day === recentDiscrepancyDay && sIdx === 1 && isMorning;
          const forceEntryAbsent =
            (day === recentDiscrepancyDay && sIdx === 0 && isMorning) ||
            (day === recentDiscrepancyDay2 && sIdx === 0 && !isMorning);

          const score = hashScore(dIdx, sIdx, isMorning ? 1 : 2);
          const hasEntry = forceNoEntryPresent ? false : (forceEntryAbsent ? true : score < 95);

          if (hasEntry) {
            const isLate = !forceEntryAbsent && score >= 85;
            const minuteOffset = isLate ? 32 + (score % 22) : 5 + (score % 28); // Mañana: 07:20..07:43 puntual, 07:47..08:09 tarde
            const baseHour = isMorning ? 7 : 12;
            const totalMinutes = 15 + minuteOffset;
            const hh = String(baseHour + Math.floor(totalMinutes / 60)).padStart(2, '0');
            const mm = String(totalMinutes % 60).padStart(2, '0');
            const arrivalIso = `${day}T${hh}:${mm}:00-05:00`;
            const punctuality = isLate ? 'LATE' : 'ON_TIME';

            entVals.push(
              `($${np++}, $${np++}, $${np++}, $${np++}, $${np++}, $${np++}::timestamptz, $${np++}::timestamptz, 'SERVER_OBSERVED', $${np++}, 'NONE', 'QR', $${np++}, 'ACTIVE')`
            );
            entParams.push(
              state.schoolId,
              gateDayId,
              state.gatePointId,
              st.student_id,
              credMap.get(st.student_id) || null,
              arrivalIso,
              arrivalIso,
              punctuality,
              gateStaff.id
            );
            gateEntriesInserted++;
          }
        }

        if (expVals.length > 0) {
          await client.query(
            `INSERT INTO app.gate_expected (gate_day_id, school_id, student_id, section_id, enrollment_snapshot, exempt)
             VALUES ${expVals.join(', ')}`,
            expParams
          );
        }
        if (entVals.length > 0) {
          await client.query(
            `INSERT INTO app.gate_entries (school_id, gate_day_id, gate_point_id, student_id, credential_id, observed_at, effective_arrival_at, time_source, punctuality, justification, method, actor_id, status)
             VALUES ${entVals.join(', ')}`,
            entParams
          );
        }
      }

      // B. Sesiones de aula cerradas (respetando DEC-18: solo filas PRESENT; sin filas ABSENT automáticas)
      for (const [sectionId, secStudents] of bySection.entries()) {
        const isMorning = secStudents[0].shift_id === state.mananaShiftId;
        const owner = isMorning ? teacher1 : teacher2;
        const openIso = `${day}T${isMorning ? '08:00:00' : '13:30:00'}-05:00`;
        const closeIso = `${day}T${isMorning ? '08:25:00' : '13:55:00'}-05:00`;

        const csRes = await client.query(
          `INSERT INTO app.class_sessions (school_id, section_id, school_day, state, quality_status, owner_id, ownership_version, opened_by, opened_at, closed_by, closed_at, roster_version, closure_cycle, version)
           VALUES ($1, $2, $3::date, 'CLOSED', 'NORMAL', $4, 1, $4, $5::timestamptz, $4, $6::timestamptz, 1, 1, 2)
           RETURNING id`,
          [state.schoolId, sectionId, day, owner.id, openIso, closeIso]
        );
        const sessionId = csRes.rows[0].id;
        classSessionsInserted++;

        const rosVals: string[] = [];
        const rosParams: any[] = [];
        let rp = 1;

        const resVals: string[] = [];
        const resParams: any[] = [];
        let cp = 1;

        for (let sIdx = 0; sIdx < secStudents.length; sIdx++) {
          const st = secStudents[sIdx];
          rosVals.push(`($${rp++}, $${rp++}, $${rp++}, $${rp++}::jsonb, FALSE)`);
          rosParams.push(
            sessionId,
            state.schoolId,
            st.student_id,
            JSON.stringify({ code: st.student_code, section: st.section_name })
          );

          // Determinar si el alumno quedó PRESENT o NOT_REGISTERED (DEC-18: sin fila en class_results)
          const shiftStudents = byShift.get(st.shift_id)!;
          const shiftIdx = shiftStudents.findIndex((x) => x.student_id === st.student_id);
          const forceEntryAbsent =
            (day === recentDiscrepancyDay && shiftIdx === 0 && isMorning) ||
            (day === recentDiscrepancyDay2 && shiftIdx === 0 && !isMorning);
          const forceNoEntryPresent = day === recentDiscrepancyDay && shiftIdx === 1 && isMorning;

          const score = hashScore(dIdx, shiftIdx, isMorning ? 1 : 2);
          const isPresent = forceEntryAbsent ? false : (forceNoEntryPresent ? true : score < 93);

          if (isPresent) {
            const recordedIso = `${day}T${isMorning ? '08:10:00' : '13:40:00'}-05:00`;
            resVals.push(
              `($${cp++}, $${cp++}, $${cp++}, $${cp++}::date, 'PRESENT', 'UNDETERMINED', 'NONE', $${cp++}::timestamptz, 'SERVER_OBSERVED', 'MANUAL', $${cp++}, 'ACTIVE')`
            );
            resParams.push(
              state.schoolId,
              sessionId,
              st.student_id,
              day,
              recordedIso,
              owner.id
            );
            classResultsInserted++;
          }
        }

        if (rosVals.length > 0) {
          await client.query(
            `INSERT INTO app.class_roster (session_id, school_id, student_id, enrollment_snapshot, exempt)
             VALUES ${rosVals.join(', ')}`,
            rosParams
          );
        }
        if (resVals.length > 0) {
          await client.query(
            `INSERT INTO app.class_results (school_id, session_id, student_id, school_day, presence, punctuality, justification, recorded_at, time_source, method, actor_id, status)
             VALUES ${resVals.join(', ')}`,
            resParams
          );
        }
      }
    }

    // C. Sembrar 2 correcciones (1 aprobada y 1 pendiente de decisión para probar ST-23)
    if (recentDiscrepancyDay && enrolled.length >= 2) {
      const sampleSt1 = enrolled[0];
      const sampleSt2 = enrolled[1];
      await client.query(
        `INSERT INTO app.corrections (school_id, context, student_id, school_day, type, status, requested_change, reason, requested_by, decided_by, decided_at, decision_reason)
         VALUES
           ($1, 'GATE', $2, $3::date, 'JUSTIFICATION', 'APPROVED', '{"justification":"JUSTIFIED"}'::jsonb, 'Constancia médica presentada en secretaría', $4, $4, NOW(), 'Aprobada con sustento físico'),
           ($1, 'CLASS', $5, $3::date, 'MISSING_RECORD', 'SUBMITTED', '{"presence":"PRESENT"}'::jsonb, 'Estudiante llegó tras atención en tópico escolar', $6, NULL, NULL, NULL)`,
        [state.schoolId, sampleSt1.student_id, recentDiscrepancyDay, admin.id, sampleSt2.student_id, teacher1.id]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  // 6. Ejecutar detección real de discrepancias en los últimos 2 días lectivos (vía SupervisionService)
  let detectedDiscrepancies = 0;
  for (const d of [recentDiscrepancyDay2, recentDiscrepancyDay].filter(Boolean)) {
    const items = await supervisionService.detectDiscrepancies(admin.id, state.schoolId, { schoolDay: d });
    detectedDiscrepancies += items.length;
  }

  console.log(JSON.stringify({
    status: 'HISTORY_GENERATED',
    schoolName: state.schoolName,
    schoolDaysCovered: { from: schoolDays[0], to: schoolDays[schoolDays.length - 1], totalDays: schoolDays.length, todayLeftOpen: todayLima },
    studentsProcessed: enrolled.length,
    gateDaysInserted,
    gateEntriesInserted,
    classSessionsInserted,
    classResultsInserted,
    detectedDiscrepancies,
    guardianPortalLogin: guardianActivatedEmail ? { email: guardianActivatedEmail, password: state.password } : 'Importa primero 02_familias_colegio_2026.xlsx para activar el portal del apoderado',
    qrTokensFile: 'scratch/sim-qr-tokens.txt',
  }, null, 2));

  await pool.end();
  process.exit(0);
}

console.error('Indica una acción: --init, --code o --history (usa --help para ver opciones).');
await pool.end();
process.exit(1);
