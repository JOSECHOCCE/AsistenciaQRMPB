import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { Clock, SystemClock } from '../utils/clock.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../contracts/errors.js';
import {
  RoleGuideCatalog,
  RoleGuide,
  RunbookCatalog,
  InstitutionalRunbook,
  PilotWalkthroughCheckInput,
  PilotWalkthroughCheckInputSchema,
  PilotWalkthroughResult,
  HandoverDeliveryInput,
  HandoverDeliveryInputSchema,
  HandoverDeliveryRecord,
} from '../contracts/dtos/handover.js';

export class HandoverService {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock = new SystemClock()
  ) {}

  /**
   * Obtiene los roles de un actor para una escuela determinada.
   */
  private async getActorRoles(actorId: string, schoolId: string): Promise<string[]> {
    if (actorId === 'INTERNAL_SERVICE' || actorId === 'SYSTEM_SCHEDULER') {
      return ['SERVICE', 'ADMIN'];
    }

    const today = this.clock.todaySchoolDay();
    const res = await this.pool.query(
      `SELECT role FROM app.account_roles
       WHERE account_id = $1
         AND school_id = $2
         AND valid_from <= $3
         AND (valid_to IS NULL OR valid_to >= $3)`,
      [actorId, schoolId, today]
    );

    return res.rows.map((r: { role: string }) => r.role);
  }

  /**
   * Verifica que el actor posea rol ADMIN o SERVICE.
   */
  private async assertAdminOrService(actorId: string, schoolId: string): Promise<void> {
    const roles = await this.getActorRoles(actorId, schoolId);
    if (!roles.includes('ADMIN') && !roles.includes('SERVICE')) {
      throw new ForbiddenError(
        'Acceso denegado: solo personal administrativo o servicio del sistema puede gestionar actas de entrega institucional (RF-OPS-11)'
      );
    }
  }

  /**
   * Retorna el catálogo institucional de guías por rol (RF-OPS-11, docs/18 §5–§6).
   */
  public getRoleGuides(): RoleGuideCatalog {
    const guides: RoleGuide[] = [
      {
        role: 'GATE_OPERATOR',
        title: 'Guía de Operación: Control de Ingreso en Puerta',
        summary: 'Procedimiento de escaneo rápido de credenciales QR en portería con preview verificado y contingencia sin internet.',
        prerequisites: [
          'Credencial de operador de puerta activa',
          'Punto de puerta asignado',
          'Dispositivo con cámara y sincronización de reloj',
        ],
        walkthroughSteps: [
          '1. Iniciar sesión y seleccionar el punto de acceso asignado.',
          '2. Escanear código QR del estudiante mediante la cámara del dispositivo.',
          '3. Verificar pantalla de preview de identidad (foto, nombres, sección y turno).',
          '4. Confirmar registro para commit en base de datos.',
          '5. Observar confirmación visual del ingreso (luz/estado confirmado).',
        ],
        contingencySteps: [
          '1. Si no hay conexión a internet, la app mostrará "No confirmado" inmediatamente.',
          '2. Prohibido acumular colas locales ciegas sin confirmación de red.',
          '3. Utilizar planilla física de contingencia institucional con sello de portería.',
          '4. Notificar a soporte técnico institucional según runbook INTERNET_OUTAGE.',
        ],
        securityAndPrivacyRules: [
          'Prohibido tomar fotografías a estudiantes, registrar PII de menores o almacenar datos de menores en galerías privadas.',
          'No compartir credenciales de operador.',
          'Reportar inmediatamente credenciales QR extraviadas para revocación.',
        ],
      },
      {
        role: 'TEACHER',
        title: 'Guía Docente: Asistencia Escolar Diaria en Aula',
        summary: 'Procedimiento de apertura de sesión diaria por sección anual, registro nominal (roll call) y cierre de jornada.',
        prerequisites: [
          'Asignación docente vigente a la sección anual',
          'Calendario lectivo abierto en día hábil',
          'Dispositivo de aula con acceso a la red institucional',
        ],
        walkthroughSteps: [
          '1. Acceder al módulo de aula y seleccionar la sección anual asignada.',
          '2. Iniciar sesión diaria de asistencia para la fecha lectiva.',
          '3. Realizar pase de lista nominal marcando estado: Presente, Tarde o Justificado.',
          '4. Visualizar resumen consolidado en pantalla de preview antes de confirmar.',
          '5. Proceder al cierre formal de la sesión de aula con confirmación de resumen.',
        ],
        contingencySteps: [
          '1. Si se interrumpe la sesión antes de completar el registro, permanece en estado PENDIENTE.',
          '2. En ningún caso un proceso automático o job marcará faltas automáticas por abandono de sesión.',
          '3. En caso de ausencia imprevista del docente, el administrador toma la sesión mediante procedimiento auditado.',
        ],
        securityAndPrivacyRules: [
          'La asistencia de aula es independiente del escaneo de puerta; no exigir ni fabricar registros de puerta.',
          'Prohibido divulgar motivos confidenciales de justificaciones médicas a terceros.',
          'No compartir pantalla con datos personales sensibles de estudiantes ante el alumnado.',
        ],
      },
      {
        role: 'GUARDIAN',
        title: 'Guía para Familias: Portal Familiar de Asistencia',
        summary: 'Procedimiento de consulta del estado de asistencia de estudiantes vinculados y presentación de justificaciones.',
        prerequisites: [
          'Vínculo verificado de apoderado con el estudiante',
          'Cuenta con correo electrónico institucional confirmado',
        ],
        walkthroughSteps: [
          '1. Iniciar sesión en el portal familiar mediante correo institucional verificado.',
          '2. Visualizar panel con el listado de hijos/pupilos vinculados.',
          '3. Consultar historial de asistencias en puerta y aula por fecha lectiva.',
          '4. En caso de inasistencia, cargar solicitud de justificación con sustento documental.',
          '5. Dar seguimiento al estado de aprobación emitido por la dirección.',
        ],
        contingencySteps: [
          '1. En Fase 1 no existen notificaciones automáticas por WhatsApp, SMS o llamadas push.',
          '2. La familia consulta de forma autónoma en el portal institucional.',
          '3. Si no puede acceder a su cuenta, solicitar restablecimiento al oficial de soporte institucional.',
        ],
        securityAndPrivacyRules: [
          'El apoderado solo puede visualizar información de sus propios hijos/pupilos verificados.',
          'Prohibido compartir credenciales de acceso con terceras personas.',
          'El apoderado puede ejercer derechos de acceso y rectificación según la política de privacidad ARCO.',
        ],
      },
      {
        role: 'ADMIN',
        title: 'Guía de Administración y Operación Institucional',
        summary: 'Procedimiento para gestión de estructura escolar, políticas de retención, monitoreo y contingencias operativas.',
        prerequisites: [
          'Credencial con rol ADMIN vigente',
          'MFA habilitado en la cuenta institucional',
        ],
        walkthroughSteps: [
          '1. Configurar año escolar, turnos, grados, secciones y calendario lectivo.',
          '2. Gestionar matrículas y vinculaciones familiares estudiante-apoderado.',
          '3. Supervisar sesiones de aula y discrepancias operativas puerta/aula.',
          '4. Gestionar políticas de retención de datos ARCO y respaldos verificados.',
          '5. Atender incidencias y aplicar los runbooks institucionales correspondientes.',
        ],
        contingencySteps: [
          '1. Aplicar runbooks ante caídas de servicio, base de datos o conectividad.',
          '2. Reconciliar operaciones pendientes utilizando registros de contingencia auditados.',
          '3. Ejecutar ensayos de restauración semestrales en entornos aislados.',
        ],
        securityAndPrivacyRules: [
          'Estricto principio de mínimo privilegio en asignación de roles.',
          'Prohibido purgar registros de auditoría inmutables.',
          'Garantizar que todo respaldo y restauración mantenga los envíos externos deshabilitados en pruebas.',
        ],
      },
    ];

    return { guides };
  }

  /**
   * Retorna el catálogo institucional de runbooks para contingencias (RF-OPS-11, docs/18 §5).
   */
  public getRunbooks(): RunbookCatalog {
    const runbooks: InstitutionalRunbook[] = [
      {
        incidentCode: 'INTERNET_OUTAGE',
        incidentName: 'Corte de conectividad a Internet en puerta o aula',
        initialResponse: 'Mostrar no confirmado inmediatamente, evitar colas locales ciegas, activar contingencia institucional en papel.',
        verifiableRecovery: 'Consultar operaciones inciertas al retornar conexión y cargar contingencia con fuente separada verificada.',
        responsibleRole: 'GATE_OPERATOR / TEACHER',
      },
      {
        incidentCode: 'DATABASE_UNAVAILABLE',
        incidentName: 'Caída o inaccesibilidad de la base de datos relacional',
        initialResponse: 'Bloquear escrituras de negocio, marcar ámbito afectado en estado no disponible, alertar a soporte técnico institucional.',
        verifiableRecovery: 'Verificar probes de salud real (health/readiness), reconciliar transacciones pendientes y reabrir acceso controlado.',
        responsibleRole: 'ADMIN / SUPPORT_LEAD',
      },
      {
        incidentCode: 'TEACHER_SESSION_ABANDONED',
        incidentName: 'Docente abandona sesión de aula sin completar o cerrar registro',
        initialResponse: 'Mantener sesión en estado OPEN/PENDIENTE, avisar internamente al tutor al consultar; prohibir faltas automáticas.',
        verifiableRecovery: 'Transferencia o toma administrativa auditada por ADMIN y reconciliación manual sin falsas ausencias por job.',
        responsibleRole: 'ADMIN / TUTOR',
      },
      {
        incidentCode: 'QR_LOST',
        incidentName: 'Credencial QR de estudiante extraviada o sustraída',
        initialResponse: 'Revocar inmediatamente la credencial QR anterior en el sistema y emitir una nueva reposición con token seguro.',
        verifiableRecovery: 'Probar intento de escaneo con el QR revocado para constatar rechazo obligatorio en puerta y aula.',
        responsibleRole: 'ADMIN',
      },
      {
        incidentCode: 'ACCOUNT_COMPROMISED',
        incidentName: 'Cuenta de usuario o credencial administrativa comprometida',
        initialResponse: 'Desactivar o revocar cuenta comprometida, invalidar sesiones activas, rotar secretos afectados y preservar auditoría.',
        verifiableRecovery: 'Revisar alcance en registros de auditoría, recuperar acceso bajo canal institucional seguro y emitir reporte de seguridad.',
        responsibleRole: 'DATA_PROTECTION_OFFICER / ADMIN',
      },
      {
        incidentCode: 'GATE_CLOSURE_DELAYED',
        incidentName: 'Cierre de puerta por turno atrasado o bloqueado',
        initialResponse: 'Revisar estado de jornada e incidencias en puerta; reanudar o reprogramar job de cierre sin alterar aula.',
        verifiableRecovery: 'Constatar que el cierre de puerta no genere ausencias automáticas ni modifique registros de aula.',
        responsibleRole: 'ADMIN / SUPPORT_LEAD',
      },
      {
        incidentCode: 'FAULTY_DEPLOYMENT',
        incidentName: 'Despliegue defectuoso o error de versión en producción',
        initialResponse: 'Ejecutar rollback inmediato de versión de aplicación compatible hacia la última entrega estable documentada.',
        verifiableRecovery: 'Comprobar integridad del esquema, reconciliar operaciones pendientes y ejecutar smoke tests críticos de puerta y aula.',
        responsibleRole: 'SUPPORT_LEAD / ADMIN',
      },
      {
        incidentCode: 'QUOTA_EXHAUSTED',
        incidentName: 'Cuota de almacenamiento de DB o objetos próxima a agotarse',
        initialResponse: 'Mostrar dependencia afectada sin corromper datos; mantener integridad referencial y alertar a dirección.',
        verifiableRecovery: 'Ampliación autorizada de capacidad institucional o archivo legítimo según políticas de retención aprobadas.',
        responsibleRole: 'ADMIN / SUPPORT_LEAD',
      },
    ];

    return { runbooks };
  }

  /**
   * Verifica que operadores de puerta, tutores de aula y familias hayan completado
   * sus recorridos del piloto (TC-OPS-11-P).
   */
  public async verifyPilotWalkthroughs(
    input: PilotWalkthroughCheckInput,
    actorId: string
  ): Promise<PilotWalkthroughResult> {
    const parseResult = PilotWalkthroughCheckInputSchema.safeParse(input);
    if (!parseResult.success) {
      throw new ValidationError(
        parseResult.error.errors.map((e) => e.message).join('; ')
      );
    }
    const parsed = parseResult.data;
    await this.assertAdminOrService(actorId, parsed.schoolId);

    // 1. Verificación del recorrido de operador de puerta
    const gateRes = await this.pool.query(
      `SELECT count(*)::int as count FROM app.gate_entries
       WHERE school_id = $1
         AND actor_id = $2
         AND gate_point_id = $3`,
      [parsed.schoolId, parsed.gateOperatorAccountId, parsed.gatePointId]
    );
    const gateEntriesCount = gateRes.rows[0]?.count ?? 0;
    const gateWalkthroughCompleted = gateEntriesCount > 0;

    // 2. Verificación del recorrido de docente/tutor de aula
    const classRes = await this.pool.query(
      `SELECT count(*)::int as count FROM app.class_sessions
       WHERE section_id = $1
         AND (owner_id = $2 OR opened_by = $2)`,
      [parsed.sectionId, parsed.teacherAccountId]
    );
    const classSessionsCount = classRes.rows[0]?.count ?? 0;
    const classroomWalkthroughCompleted = classSessionsCount > 0;

    // 3. Verificación del recorrido de familia / apoderado
    const guardianRes = await this.pool.query(
      `SELECT gsl.id FROM app.guardian_student_links gsl
       JOIN app.guardians g ON g.id = gsl.guardian_id
       WHERE g.school_id = $1
         AND g.account_id = $2
         AND gsl.student_id = $3
         AND gsl.status = 'ACTIVE'`,
      [parsed.schoolId, parsed.guardianAccountId, parsed.studentId]
    );
    const guardianWalkthroughCompleted = (guardianRes.rowCount ?? 0) > 0;

    const allRolesCompleted =
      gateWalkthroughCompleted &&
      classroomWalkthroughCompleted &&
      guardianWalkthroughCompleted;

    return {
      schoolId: parsed.schoolId,
      gateWalkthroughCompleted,
      classroomWalkthroughCompleted,
      guardianWalkthroughCompleted,
      allRolesCompleted,
      details: {
        gate: gateWalkthroughCompleted
          ? `Recorrido de puerta completado (${gateEntriesCount} registros de ingreso confirmados en punto asignado)`
          : 'Recorrido de puerta no completado: no se registran ingresos por el operador en el punto de acceso',
        classroom: classroomWalkthroughCompleted
          ? `Recorrido de aula completado (${classSessionsCount} sesiones diarias gestionadas para la sección)`
          : 'Recorrido de aula no completado: no se registran sesiones de aula iniciadas por el docente',
        guardian: guardianWalkthroughCompleted
          ? 'Recorrido de familia completado (apoderado con cuenta activa y vínculo verificado con el estudiante)'
          : 'Recorrido de familia no completado: vínculo apoderado-estudiante no verificado o inactivo',
      },
    };
  }

  /**
   * Ejecuta y asienta el acta de entrega y transferencia institucional (RF-OPS-11, TC-OPS-11-P/N).
   * Negativo obligatorio: No declarar entrega si faltan responsable de soporte y recuperación probada.
   */
  public async executeHandoverDelivery(
    input: HandoverDeliveryInput,
    actorId: string
  ): Promise<HandoverDeliveryRecord> {
    const parseResult = HandoverDeliveryInputSchema.safeParse(input);
    if (!parseResult.success) {
      throw new ValidationError(
        parseResult.error.errors.map((e) => e.message).join('; ')
      );
    }
    const parsed = parseResult.data;
    await this.assertAdminOrService(actorId, parsed.schoolId);

    // 1. Verificación obligatoria de Responsable de Soporte Institucional (TC-OPS-11-N)
    if (
      !parsed.supportLead ||
      !parsed.supportLead.name.trim() ||
      !parsed.supportLead.email.trim() ||
      !parsed.supportLead.role.trim()
    ) {
      throw new ValidationError(
        'No declarar entrega si falta responsable nominal de soporte institucional (RF-OPS-11, TC-OPS-11-N)'
      );
    }

    // 2. Verificación obligatoria de Responsable de Protección de Datos (DPO) (TC-OPS-11-N)
    if (
      !parsed.dataProtectionOfficer ||
      !parsed.dataProtectionOfficer.name.trim() ||
      !parsed.dataProtectionOfficer.email.trim() ||
      !parsed.dataProtectionOfficer.accreditation.trim()
    ) {
      throw new ValidationError(
        'No declarar entrega si falta responsable nominal de protección de datos (DPO) acreditado (RF-OPS-11, TC-OPS-11-N)'
      );
    }

    // 3. Verificación obligatoria de Recuperación Probada (TC-OPS-11-N)
    const restoreRes = await this.pool.query(
      `SELECT id, status, manifest_checksum_valid, database_integrity, storage_integrity,
              both_attendances_verified, links_verified, artifacts_verified, sessions_and_closures_verified
       FROM app.restore_rehearsals
       WHERE id = $1 AND school_id = $2`,
      [parsed.verifiedRestoreRehearsalId, parsed.schoolId]
    );

    if (restoreRes.rowCount === 0) {
      throw new ValidationError(
        'No declarar entrega si no existe un ensayo de recuperación probado para la institución (RF-OPS-11, TC-OPS-11-N)'
      );
    }

    const restoreRecord = restoreRes.rows[0];
    if (
      restoreRecord.status !== 'COMPLETED' &&
      restoreRecord.status !== 'VERIFIED'
    ) {
      throw new ValidationError(
        `No declarar entrega si la recuperación probada no está exitosa (estado actual: ${restoreRecord.status}) (RF-OPS-11, TC-OPS-11-N)`
      );
    }

    // 4. Verificación de independencia de cuentas personales
    if (!parsed.noPersonalAccountDependencyConfirmed) {
      throw new ValidationError(
        'No declarar entrega si el sistema depende de cuentas personales no institucionales (RF-OPS-11, docs/18 §6)'
      );
    }

    // 5. Verificación de aprobación de guías para operadores, tutores y familias
    const requiredGuideRoles = ['GATE_OPERATOR', 'TEACHER', 'GUARDIAN'];
    const missingGuides = requiredGuideRoles.filter(
      (role) => !parsed.approvedGuides.includes(role)
    );
    if (missingGuides.length > 0) {
      throw new ValidationError(
        `No declarar entrega sin aprobación de las guías de rol requeridas: ${missingGuides.join(', ')} (RF-OPS-11)`
      );
    }

    // 6. Verificación de los 8 runbooks institucionales
    const standardCatalog = this.getRunbooks();
    const requiredRunbooks = standardCatalog.runbooks.map((r) => r.incidentCode);
    const missingRunbooks = requiredRunbooks.filter(
      (code) => !parsed.approvedRunbooks.includes(code)
    );
    if (missingRunbooks.length > 0) {
      throw new ValidationError(
        `No declarar entrega sin aprobación de la totalidad de los runbooks requeridos: ${missingRunbooks.join(', ')} (RF-OPS-11)`
      );
    }

    // 7. Verificación de estado de recorridos de piloto
    const gateCountRes = await this.pool.query(
      `SELECT count(*)::int as count FROM app.gate_entries WHERE school_id = $1`,
      [parsed.schoolId]
    );
    const classCountRes = await this.pool.query(
      `SELECT count(*)::int as count FROM app.class_sessions WHERE school_id = $1`,
      [parsed.schoolId]
    );
    const guardianCountRes = await this.pool.query(
      `SELECT count(*)::int as count FROM app.guardian_student_links gsl
       JOIN app.guardians g ON g.id = gsl.guardian_id
       WHERE g.school_id = $1 AND gsl.status = 'ACTIVE'`,
      [parsed.schoolId]
    );

    const gateEntries = gateCountRes.rows[0]?.count ?? 0;
    const classSessions = classCountRes.rows[0]?.count ?? 0;
    const guardianLinks = guardianCountRes.rows[0]?.count ?? 0;

    const pilotWalkthroughsVerified =
      gateEntries > 0 && classSessions > 0 && guardianLinks > 0;

    const pilotWalkthroughSummary = {
      gateEntriesRecorded: gateEntries,
      classroomSessionsRecorded: classSessions,
      guardianLinksVerified: guardianLinks,
      pilotCompleted: pilotWalkthroughsVerified,
      verifiedAt: this.clock.now().toISOString(),
    };

    const deliveryId = randomUUID();
    const now = this.clock.now().toISOString();

    // 8. Persistencia en app.handover_deliveries
    await this.pool.query(
      `INSERT INTO app.handover_deliveries (
         id, school_id, support_lead_name, support_lead_role, support_lead_email, support_lead_phone,
         data_protection_officer_name, data_protection_officer_role, data_protection_officer_email,
         data_protection_officer_accreditation, repository_url, infrastructure_providers,
         no_personal_account_dependency_confirmed, verified_restore_rehearsal_id,
         approved_guides, approved_runbooks, pilot_walkthroughs_verified, pilot_walkthrough_summary,
         accepted_by_institution, handover_notes, created_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $21)`,
      [
        deliveryId,
        parsed.schoolId,
        parsed.supportLead.name,
        parsed.supportLead.role,
        parsed.supportLead.email,
        parsed.supportLead.phone,
        parsed.dataProtectionOfficer.name,
        parsed.dataProtectionOfficer.role,
        parsed.dataProtectionOfficer.email,
        parsed.dataProtectionOfficer.accreditation,
        parsed.repositoryUrl,
        JSON.stringify(parsed.infrastructureProviders),
        parsed.noPersonalAccountDependencyConfirmed,
        parsed.verifiedRestoreRehearsalId,
        JSON.stringify(parsed.approvedGuides),
        JSON.stringify(parsed.approvedRunbooks),
        pilotWalkthroughsVerified,
        JSON.stringify(pilotWalkthroughSummary),
        parsed.acceptedByInstitution,
        parsed.handoverNotes ?? null,
        now,
      ]
    );

    // 9. Registro en auditoría inmutable
    const dbActorId = (actorId === 'INTERNAL_SERVICE' || actorId === 'SYSTEM_SCHEDULER') ? null : actorId;
    await this.pool.query(
      `INSERT INTO app.audit_events (
         id, school_id, actor_id, action, object_type, object_id,
         reason, details
       ) VALUES ($1, $2, $3, 'HANDOVER_DELIVERY_EXECUTED', 'HANDOVER_DELIVERY', $4, $5, $6)`,
      [
        randomUUID(),
        parsed.schoolId,
        dbActorId,
        deliveryId,
        'Acta formal de entrega y transferencia institucional completada (RF-OPS-11)',
        JSON.stringify({
          deliveryId,
          supportLead: parsed.supportLead.email,
          dpo: parsed.dataProtectionOfficer.email,
          verifiedRestoreRehearsalId: parsed.verifiedRestoreRehearsalId,
          approvedGuidesCount: parsed.approvedGuides.length,
          approvedRunbooksCount: parsed.approvedRunbooks.length,
          pilotWalkthroughsVerified,
        }),
      ]
    );

    return {
      id: deliveryId,
      schoolId: parsed.schoolId,
      supportLead: parsed.supportLead,
      dataProtectionOfficer: parsed.dataProtectionOfficer,
      repositoryUrl: parsed.repositoryUrl,
      infrastructureProviders: parsed.infrastructureProviders,
      noPersonalAccountDependencyConfirmed: parsed.noPersonalAccountDependencyConfirmed,
      verifiedRestoreRehearsalId: parsed.verifiedRestoreRehearsalId,
      approvedGuides: parsed.approvedGuides,
      approvedRunbooks: parsed.approvedRunbooks,
      pilotWalkthroughsVerified,
      pilotWalkthroughSummary,
      acceptedByInstitution: parsed.acceptedByInstitution,
      handoverNotes: parsed.handoverNotes ?? null,
      createdAt: now,
      updatedAt: now,
    };
  }

  /**
   * Lista las actas de entrega institucional registradas.
   */
  public async listHandoverDeliveries(
    schoolId: string,
    actorId: string
  ): Promise<HandoverDeliveryRecord[]> {
    await this.assertAdminOrService(actorId, schoolId);

    const res = await this.pool.query(
      `SELECT * FROM app.handover_deliveries
       WHERE school_id = $1
       ORDER BY created_at DESC`,
      [schoolId]
    );

    return res.rows.map((row: any) => ({
      id: row.id,
      schoolId: row.school_id,
      supportLead: {
        name: row.support_lead_name,
        role: row.support_lead_role,
        email: row.support_lead_email,
        phone: row.support_lead_phone,
      },
      dataProtectionOfficer: {
        name: row.data_protection_officer_name,
        role: row.data_protection_officer_role,
        email: row.data_protection_officer_email,
        accreditation: row.data_protection_officer_accreditation,
      },
      repositoryUrl: row.repository_url,
      infrastructureProviders: typeof row.infrastructure_providers === 'string'
        ? JSON.parse(row.infrastructure_providers)
        : row.infrastructure_providers,
      noPersonalAccountDependencyConfirmed: row.no_personal_account_dependency_confirmed,
      verifiedRestoreRehearsalId: row.verified_restore_rehearsal_id,
      approvedGuides: typeof row.approved_guides === 'string'
        ? JSON.parse(row.approved_guides)
        : row.approved_guides,
      approvedRunbooks: typeof row.approved_runbooks === 'string'
        ? JSON.parse(row.approved_runbooks)
        : row.approved_runbooks,
      pilotWalkthroughsVerified: row.pilot_walkthroughs_verified,
      pilotWalkthroughSummary: typeof row.pilot_walkthrough_summary === 'string'
        ? JSON.parse(row.pilot_walkthrough_summary)
        : row.pilot_walkthrough_summary,
      acceptedByInstitution: row.accepted_by_institution,
      handoverNotes: row.handover_notes,
      createdAt: row.created_at.toISOString ? row.created_at.toISOString() : String(row.created_at),
      updatedAt: row.updated_at.toISOString ? row.updated_at.toISOString() : String(row.updated_at),
    }));
  }
}
