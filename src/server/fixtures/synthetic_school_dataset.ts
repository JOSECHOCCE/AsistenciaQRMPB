import { Pool } from 'pg';

export type EducationalLevel = 'PRIMARIA' | 'SECUNDARIA';
export type Shift = 'MANANA' | 'TARDE';
export type StaffRole = 'ADMIN' | 'TEACHER' | 'CONTROL_STAFF' | 'GUARDIAN';

export interface SyntheticSchool {
  id: string;
  name: string;
  timezone: string;
  status: 'ACTIVE';
}

export interface SyntheticAcademicYear {
  id: string;
  schoolId: string;
  name: string;
  startDate: string;
  endDate: string;
  status: 'ACTIVE';
}

export interface SyntheticSection {
  id: string;
  schoolId: string;
  academicYearId: string;
  level: EducationalLevel;
  grade: number;
  letter: string;
  displayName: string;
  shift: Shift;
  tutorAccountId: string;
}

export interface SyntheticStudent {
  id: string;
  syntheticDocNumber: string;
  givenNames: string;
  familyNames: string;
  level: EducationalLevel;
  sectionId: string;
  isExemptCase: boolean;
  isTransferredCase: boolean;
  isRevokedCredentialCase: boolean;
}

export interface SyntheticGuardian {
  id: string;
  accountId: string;
  displayName: string;
  email: string;
  studentIds: string[];
  isRevokedLinkCase: boolean;
}

export interface SyntheticStaffAccount {
  id: string;
  email: string;
  givenNames: string;
  familyNames: string;
  role: StaffRole;
  scopeType: 'SCHOOL' | 'SECTION' | 'GATE_SHIFT';
  scopeId?: string | null;
}

export interface SyntheticDataset {
  school: SyntheticSchool;
  academicYear: SyntheticAcademicYear;
  sections: SyntheticSection[];
  students: SyntheticStudent[];
  guardians: SyntheticGuardian[];
  staffAccounts: SyntheticStaffAccount[];
}

/**
 * Genera un conjunto sintético determinista de 800 estudiantes, 40 secciones y ambos turnos
 * cumpliendo estrictamente con RN-16 (sin datos reales de menores).
 */
export function generateSyntheticDataset(): SyntheticDataset {
  const schoolId = '00000000-0000-4000-8000-000000000001';
  const academicYearId = '00000000-0000-4000-8000-000000000002';

  const school: SyntheticSchool = {
    id: schoolId,
    name: 'Colegio San Martín de Porres (Demo Sintética v3)',
    timezone: 'America/Lima',
    status: 'ACTIVE',
  };

  const academicYear: SyntheticAcademicYear = {
    id: academicYearId,
    schoolId,
    name: 'Año Académico 2026',
    startDate: '2026-03-01',
    endDate: '2026-12-20',
    status: 'ACTIVE',
  };

  const staffAccounts: SyntheticStaffAccount[] = [];

  // 1. Administrador general
  const adminId = '00000000-0000-4000-8000-000000000010';
  staffAccounts.push({
    id: adminId,
    email: 'admin.sintetico@colegio.edu.pe',
    givenNames: 'Administrador',
    familyNames: 'Sintético General',
    role: 'ADMIN',
    scopeType: 'SCHOOL',
    scopeId: schoolId,
  });

  // 2. Personal de control de ingreso (5 operadores)
  for (let i = 1; i <= 5; i++) {
    const pad = String(i).padStart(2, '0');
    staffAccounts.push({
      id: `00000000-0000-4000-8000-00000000002${i}`,
      email: `control.puerta.${pad}@colegio.edu.pe`,
      givenNames: `Operador Puerta ${pad}`,
      familyNames: 'Sintético Control',
      role: 'CONTROL_STAFF',
      scopeType: 'GATE_SHIFT',
      scopeId: null,
    });
  }

  // 3. Crear 40 secciones y sus 40 docentes tutores
  // Primaria: 1° a 6° grado, secciones A, B, C, D (24 secciones, turno MAÑANA)
  // Secundaria: 1° a 5° grado, secciones A, B, C, D (16 secciones, turno TARDE)
  const sections: SyntheticSection[] = [];
  const sectionLetters = ['A', 'B', 'C', 'D'];
  let sectionCounter = 0;

  // Primaria (24 secciones)
  for (let grade = 1; grade <= 6; grade++) {
    for (const letter of sectionLetters) {
      sectionCounter++;
      const tutorId = `00000000-0000-4000-8000-0000000001${String(sectionCounter).padStart(2, '0')}`;
      const sectionId = `00000000-0000-4000-8000-0000000010${String(sectionCounter).padStart(2, '0')}`;

      staffAccounts.push({
        id: tutorId,
        email: `tutor.pri.${grade}${letter.toLowerCase()}@colegio.edu.pe`,
        givenNames: `Docente Tutor Pri ${grade}°${letter}`,
        familyNames: 'Sintético Primaria',
        role: 'TEACHER',
        scopeType: 'SECTION',
        scopeId: sectionId,
      });

      sections.push({
        id: sectionId,
        schoolId,
        academicYearId,
        level: 'PRIMARIA',
        grade,
        letter,
        displayName: `Primaria ${grade}° ${letter}`,
        shift: 'MANANA',
        tutorAccountId: tutorId,
      });
    }
  }

  // Secundaria (16 secciones exactas distribuidas en los 5 grados)
  // Grado 1: A, B, C, D (4) | Grados 2 a 5: A, B, C (3x4 = 12) -> Total = 16 secciones
  for (let grade = 1; grade <= 5; grade++) {
    const lettersForGrade = grade === 1 ? ['A', 'B', 'C', 'D'] : ['A', 'B', 'C'];
    for (const letter of lettersForGrade) {
      sectionCounter++;
      const tutorId = `00000000-0000-4000-8000-0000000001${String(sectionCounter).padStart(2, '0')}`;
      const sectionId = `00000000-0000-4000-8000-0000000010${String(sectionCounter).padStart(2, '0')}`;

      staffAccounts.push({
        id: tutorId,
        email: `tutor.sec.${grade}${letter.toLowerCase()}@colegio.edu.pe`,
        givenNames: `Docente Tutor Sec ${grade}°${letter}`,
        familyNames: 'Sintético Secundaria',
        role: 'TEACHER',
        scopeType: 'SECTION',
        scopeId: sectionId,
      });

      sections.push({
        id: sectionId,
        schoolId,
        academicYearId,
        level: 'SECUNDARIA',
        grade,
        letter,
        displayName: `Secundaria ${grade}° ${letter}`,
        shift: 'TARDE',
        tutorAccountId: tutorId,
      });
    }
  }

  // 4. Crear exactamente 800 estudiantes (20 estudiantes por cada una de las 40 secciones)
  const students: SyntheticStudent[] = [];
  let studentGlobalCounter = 0;

  for (const section of sections) {
    for (let sIndex = 1; sIndex <= 20; sIndex++) {
      studentGlobalCounter++;
      const paddedNum = String(studentGlobalCounter).padStart(3, '0');
      const studentId = `00000000-0000-4000-8000-000000010${paddedNum}`;

      // Configurar casos de prueba específicos
      const isExemptCase = studentGlobalCounter === 10 || studentGlobalCounter === 250;
      const isTransferredCase = studentGlobalCounter === 20 || studentGlobalCounter === 300;
      const isRevokedCredentialCase = studentGlobalCounter === 30 || studentGlobalCounter === 400;

      students.push({
        id: studentId,
        syntheticDocNumber: `SYN-${String(studentGlobalCounter).padStart(6, '0')}`,
        givenNames: `Estudiante Sintético ${paddedNum}`,
        familyNames: `Sintético Prueba ${section.level === 'PRIMARIA' ? 'Mañana' : 'Tarde'}`,
        level: section.level,
        sectionId: section.id,
        isExemptCase,
        isTransferredCase,
        isRevokedCredentialCase,
      });
    }
  }

  // 5. Crear apoderados y grupos familiares con hermanos
  const guardians: SyntheticGuardian[] = [];
  let guardianCounter = 0;

  // Asignar hermanos: vincular parejas de alumnos (ej. Alumno de Primaria con Alumno de Secundaria)
  for (let i = 0; i < 30; i++) {
    guardianCounter++;
    const pad = String(guardianCounter).padStart(3, '0');
    const primaryStudent = students[i]; // Primaria
    const secondaryStudent = students[480 + i]; // Secundaria (800 total, 480 primaria, 320 secundaria)

    guardians.push({
      id: `00000000-0000-4000-8000-000000020${pad}`,
      accountId: `00000000-0000-4000-8000-000000030${pad}`,
      displayName: `Apoderado Familia Sintética ${pad}`,
      email: `apoderado.familia.${pad}@correo-prueba.pe`,
      studentIds: [primaryStudent.id, secondaryStudent.id],
      isRevokedLinkCase: i === 0, // El primer apoderado tiene caso de enlace revocado
    });
  }

  // Asignar apoderados individuales para el resto de los estudiantes
  // (para simplificar el dataset base)
  for (let i = 30; i < 70; i++) {
    guardianCounter++;
    const pad = String(guardianCounter).padStart(3, '0');
    guardians.push({
      id: `00000000-0000-4000-8000-000000020${pad}`,
      accountId: `00000000-0000-4000-8000-000000030${pad}`,
      displayName: `Apoderado Sintético Individual ${pad}`,
      email: `apoderado.ind.${pad}@correo-prueba.pe`,
      studentIds: [students[i].id],
      isRevokedLinkCase: false,
    });
  }

  return {
    school,
    academicYear,
    sections,
    students,
    guardians,
    staffAccounts,
  };
}

export interface SeedResult {
  success: boolean;
  schoolId: string;
  accountsCount: number;
}

/**
 * Siembra de fundación en PostgreSQL: inserta de forma idempotente en las tablas
 * base actualmente existentes (app.schools, app.academic_years, app.accounts, app.account_roles, app.scope_grants).
 * NO exige tablas aún pendientes (como students o sections que pertenecerán a módulos posteriores).
 */
export async function seedFoundationData(
  pool: Pool,
  dataset: SyntheticDataset = generateSyntheticDataset()
): Promise<SeedResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Escuela
    await client.query(
      `INSERT INTO app.schools (id, name, timezone, status)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [dataset.school.id, dataset.school.name, dataset.school.timezone, dataset.school.status]
    );

    // 2. Año académico
    await client.query(
      `INSERT INTO app.academic_years (id, school_id, name, start_date, end_date, status)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [
        dataset.academicYear.id,
        dataset.school.id,
        dataset.academicYear.name,
        dataset.academicYear.startDate,
        dataset.academicYear.endDate,
        dataset.academicYear.status,
      ]
    );

    // 3. Cuentas de personal (Admin, Docentes y Operadores)
    for (const staff of dataset.staffAccounts) {
      const accountRes = await client.query(
        `INSERT INTO app.accounts (id, auth_provider, auth_subject, email, given_names, family_names, active)
         VALUES ($1, 'LOCAL', $2, $3, $4, $5, TRUE)
         ON CONFLICT (email) DO UPDATE SET
           given_names = EXCLUDED.given_names,
           family_names = EXCLUDED.family_names
         RETURNING id`,
        [staff.id, staff.email, staff.email, staff.givenNames, staff.familyNames]
      );

      const actualAccountId = accountRes.rows[0].id;

      // Rol
      await client.query(
        `INSERT INTO app.account_roles (account_id, school_id, role, valid_from)
         VALUES ($1, $2, $3, '2026-03-01')
         ON CONFLICT DO NOTHING`,
        [actualAccountId, dataset.school.id, staff.role]
      );

      // Grant
      await client.query(
        `INSERT INTO app.scope_grants (account_id, permission, scope_type, scope_id, valid_from)
         VALUES ($1, 'OPERATE', $2, $3, '2026-03-01')
         ON CONFLICT DO NOTHING`,
        [actualAccountId, staff.scopeType, staff.scopeId || null]
      );
    }

    await client.query('COMMIT');

    return {
      success: true,
      schoolId: dataset.school.id,
      accountsCount: dataset.staffAccounts.length,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
