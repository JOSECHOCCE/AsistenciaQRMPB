'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Camera,
  Edit3,
  FileSpreadsheet,
  IdCard,
  Lock,
  User,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import {
  deactivateStudentRecord,
  fetchStudentPhoto,
  fetchStudentRecord,
  updateStudentRecord,
  uploadStudentPhoto,
  type StudentRecord,
  type WorkspaceSchool,
} from '@/ui/lib/workspace-api';
import { WorkspaceModuleHost } from '@/ui/components/WorkspaceModuleHost';
import { RosterDeletionDialog } from '@/ui/screens/RosterDeletionDialog';
import {
  defaultRosterDate, IncorporationPlacement, SectionTransfer, useRosterWrite,
  type IncorporatedStudent, type Placement, type RosterActionContext,
} from '@/ui/screens/roster-enrollment';

export type StudentsTab = 'roster' | 'import' | 'credentials' | 'guardians';

interface StudentsScreenProps {
  school: WorkspaceSchool;
  activeTab: StudentsTab;
  pendingStudent?: { id: string } | null;
  refreshToken: number;
  onChangeTab: (tab: StudentsTab) => void;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
}

export function StudentsScreen({
  school,
  activeTab,
  pendingStudent,
  refreshToken,
  onChangeTab,
  onAccessFailure,
}: StudentsScreenProps) {
  const reduceMotion = useReducedMotion();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<StudentRecord | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [drawerMode, setDrawerMode] = useState<'view' | 'create' | 'transfer' | 'edit' | 'deactivate'>('view');
  const [saving, setSaving] = useState(false);
  const [importYearId, setImportYearId] = useState<string>('');
  const [rosterYearId, setRosterYearId] = useState('');
  const [rosterRevision, setRosterRevision] = useState(0);
  const [deleteRosterYear, setDeleteRosterYear] = useState<string | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const drawerOpen = activeTab === 'roster' && (drawerMode === 'create' || drawerMode === 'transfer' || selected !== null);
  const [rosterAction, setRosterAction] = useState<RosterActionContext | null>(null);
  const [placement, setPlacement] = useState<Placement>({ shiftId: '', gradeId: '', sectionId: '', date: '' });
  const writeRoster = useRosterWrite(school.id);

  // Form state for create / edit / deactivate
  const [formCode, setFormCode] = useState('');
  const [formGiven, setFormGiven] = useState('');
  const [formFamily, setFormFamily] = useState('');
  const [formDocType, setFormDocType] = useState('DNI');
  const [formDocNum, setFormDocNum] = useState('');
  const [deactivateReason, setDeactivateReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const openStudent = useCallback(async (studentId: string) => {
    if (!studentId) return;
    detailRequest.current?.abort();
    const request = new AbortController();
    detailRequest.current = request;
    setError(null);
    try {
      const student = await fetchStudentRecord(school.id, studentId, request.signal);
      if (request.signal.aborted) return;
      setPhotoUrl(null);
      setFormError(null);
      setSelected(student);
      setDrawerMode('view');
    } catch (err) {
      if (!request.signal.aborted) {
        setError(err instanceof Error ? err.message : 'No se pudo abrir la ficha.');
      }
    }
  }, [school.id]);

  useEffect(() => () => detailRequest.current?.abort(), [school.id, activeTab]);
  useEffect(() => {
    if (activeTab === 'roster' && pendingStudent) void openStudent(pendingStudent.id);
  }, [activeTab, pendingStudent, openStudent]);

  useEffect(() => {
    if (drawerOpen && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [drawerOpen]);

  // Load selected student's private photo
  useEffect(() => {
    if (!selected || !selected.photoAvailable) {
      setPhotoUrl(null);
      return;
    }
    const controller = new AbortController();
    fetchStudentPhoto(school.id, selected.id, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setPhotoUrl(res?.url || null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setPhotoUrl(null);
      });
    return () => controller.abort();
  }, [school.id, selected]);

  function openRosterAction(mode: 'create' | 'transfer', context: RosterActionContext) {
    detailRequest.current?.abort();
    setError(null);
    setSelected(null);
    setRosterAction(context);
    setPlacement({
      shiftId: context.shifts.length === 1 ? context.shifts[0].id : '',
      gradeId: '', sectionId: '', date: defaultRosterDate(context, school.day),
    });
    setFormCode('');
    setFormGiven('');
    setFormFamily('');
    setFormDocType('DNI');
    setFormDocNum('');
    setFormError(null);
    setDrawerMode(mode);
  }

  function openEditDrawer(st: StudentRecord) {
    setFormGiven(st.givenNames);
    setFormFamily(st.familyNames);
    setFormDocType(st.documentType || 'DNI');
    setFormDocNum(st.documentNumber || '');
    setFormError(null);
    setDrawerMode('edit');
  }

  async function handleSubmitCreate(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !rosterAction || !placement.sectionId || !placement.date) return;
    setSaving(true);
    setFormError(null);
    try {
      const { student: created } = await writeRoster<IncorporatedStudent>('/api/v1/students/enrollments', 'POST', {
        academicYearId: rosterAction.year.id, sectionId: placement.sectionId, validFrom: placement.date,
        student: {
          code: formCode.trim(), givenNames: formGiven.trim(), familyNames: formFamily.trim(),
          documentType: formDocNum.trim() ? formDocType : undefined, documentNumber: formDocNum.trim() || null,
        },
      });
      const section = rosterAction.sections.find(item => item.id === placement.sectionId)?.name;
      setNotice(`Se incorporó a ${created.givenNames} ${created.familyNames} en ${section}.`);
      setSelected(created);
      setDrawerMode('view');
      setRosterRevision((revision) => revision + 1);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Error al registrar estudiante.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmitEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    setFormError(null);
    try {
      const updated = await updateStudentRecord(school.id, selected.id, {
        givenNames: formGiven.trim(),
        familyNames: formFamily.trim(),
        documentType: formDocNum.trim() ? formDocType : null,
        documentNumber: formDocNum.trim() || null,
        expectedVersion: selected.version,
      });
      setNotice(`Datos actualizados para ${updated.givenNames} ${updated.familyNames}.`);
      setSelected({ ...updated, photoAvailable: selected.photoAvailable });
      setDrawerMode('view');
      setRosterRevision((revision) => revision + 1);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Error al guardar cambios.');
    } finally {
      setSaving(false);
    }
  }

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !selected) return;
    setSaving(true);
    setFormError(null);
    try {
      const res = await uploadStudentPhoto(school.id, selected.id, file);
      setPhotoUrl(res.url);
      setSelected({ ...selected, photoAvailable: true });
      setNotice('Fotografía actualizada correctamente.');
      setRosterRevision((revision) => revision + 1);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Error al subir fotografía.');
    } finally {
      setSaving(false);
      e.target.value = '';
    }
  }

  async function handleConfirmDeactivate(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    setFormError(null);
    try {
      await deactivateStudentRecord(school.id, selected.id, deactivateReason.trim(), selected.version);
      setNotice(`Se desactivó a ${selected.givenNames} ${selected.familyNames} conservando su historial.`);
      dialog.current?.close();
      setSelected(null);
      setDrawerMode('view');
      setDeactivateReason('');
      setRosterRevision((revision) => revision + 1);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'No se pudo desactivar al estudiante.');
    } finally {
      setSaving(false);
    }
  }

  const tabs: Array<{ id: StudentsTab; label: string; icon: React.ReactNode }> = [
    { id: 'roster', label: 'Padrón anual', icon: <UserCheck className="h-3.5 w-3.5" /> },
    { id: 'import', label: 'Importar Excel', icon: <FileSpreadsheet className="h-3.5 w-3.5" /> },
    { id: 'credentials', label: 'Carnets QR', icon: <IdCard className="h-3.5 w-3.5" /> },
    { id: 'guardians', label: 'Apoderados y vínculos', icon: <User className="h-3.5 w-3.5" /> },
  ];

  function closeStudentDialog() {
    if (saving) return;
    dialog.current?.close();
    setSelected(null);
    setDrawerMode('view');
  }

  return (
    <div className="mx-auto max-w-[1220px] space-y-6 pb-12">
      {/* Header + Gliding Frosted Glass Sub-Tabs */}
      <div className="flex flex-col justify-between gap-4 pt-1 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-serif text-[30px] font-medium leading-tight tracking-[-0.03em] text-ink">
            Estudiantes
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Padrón anual, importación Excel, carnets QR y vínculos familiares.
          </p>
        </div>

      </div>

      {/* Gliding Segmented Glass Tabs */}
      <div className="glass-control inline-flex flex-wrap rounded-2xl p-1 gap-0.5" role="tablist">
        {tabs.map((tab) => {
          const isCurrent = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              onClick={() => onChangeTab(tab.id)}
              className={`relative inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine motion-safe:transition-[background-color,color,transform] motion-safe:duration-150 motion-safe:active:scale-[0.98] ${
                isCurrent ? 'text-wine' : 'text-ink-secondary hover:bg-wine-soft hover:text-wine'
              }`}
            >
              {isCurrent && (
                <motion.span
                  layoutId={reduceMotion ? undefined : 'students-subtab-pill'}
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-xl bg-white shadow-[0_2px_10px_-2px_rgba(72,18,34,0.14)]"
                />
              )}
              <span className="relative z-10">{tab.icon}</span>
              <span className="relative z-10">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {notice && activeTab === 'roster' && (
        <div
          role="status"
          className="glass-sheet flex items-center justify-between rounded-2xl px-5 py-3 text-xs font-medium text-emerald-900"
        >
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-ink-muted hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {activeTab === 'roster' && error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          {error}
        </div>
      )}

      {activeTab === 'roster' && <div className="flex justify-end">
        <button type="button" disabled={!rosterYearId} onClick={() => setDeleteRosterYear(rosterYearId)}
          className="rounded-xl border border-rose-300 bg-white px-4 py-2.5 text-sm font-semibold text-rose-800 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50">
          Revisar borrado del padrón
        </button>
      </div>}
      {activeTab === 'roster' && (
        <WorkspaceModuleHost
          moduleKey="roster"
          school={school}
          role="ADMIN"
          refreshToken={refreshToken + rosterRevision}
          initialYearId={rosterYearId}
          onAccessFailure={onAccessFailure}
          onEnrollmentAction={openRosterAction}
          onOpenStudent={(_code, studentId) => void openStudent(studentId)}
          onRosterYearChange={(yearId) => {
            setImportYearId(yearId);
            setRosterYearId(yearId);
          }}
        />
      )}
      {activeTab === 'roster' && deleteRosterYear && <RosterDeletionDialog schoolId={school.id} yearId={deleteRosterYear}
        onClose={() => setDeleteRosterYear(null)} onAccessFailure={onAccessFailure} onSuccess={message => {
          setDeleteRosterYear(null);
          setNotice(message);
          setRosterRevision(value => value + 1);
        }} />}
      {activeTab === 'import' && (
        <WorkspaceModuleHost
          moduleKey="imports"
          school={school}
          role="ADMIN"
          refreshToken={refreshToken}
          initialYearId={importYearId}
          onAccessFailure={onAccessFailure}
          onBackToRoster={(confirmed, yearId) => {
            if (confirmed && yearId) {
              setRosterYearId(yearId);
              setImportYearId(yearId);
            }
            onChangeTab('roster');
          }}
        />
      )}
      {activeTab === 'credentials' && (
        <WorkspaceModuleHost
          moduleKey="credentials"
          school={school}
          role="ADMIN"
          refreshToken={refreshToken}
          onAccessFailure={onAccessFailure}
        />
      )}
      {activeTab === 'guardians' && (
        <WorkspaceModuleHost
          moduleKey="families"
          school={school}
          role="ADMIN"
          refreshToken={refreshToken}
          onAccessFailure={onAccessFailure}
        />
      )}

      {drawerOpen && (
        <dialog
          ref={dialog}
          aria-labelledby="student-ficha-title"
          aria-busy={saving}
          onCancel={(event) => {
            event.preventDefault();
            closeStudentDialog();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeStudentDialog();
          }}
          onKeyDown={(event) => event.stopPropagation()}
          className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-[43rem] overflow-hidden rounded-[19px] border border-hairline bg-surface p-0 text-ink shadow-[0_10px_35px_rgba(25,25,25,0.16)] backdrop:bg-[#2c2020]/36 backdrop:backdrop-blur-[5px]"
        >
          <div className="flex max-h-[calc(100dvh_-_2rem_-_2px)] flex-col">
              <div className="flex shrink-0 items-center justify-between border-b border-wine/10 px-6 py-5">
                <h2 id="student-ficha-title" className="font-serif text-xl font-medium text-ink">
                  {drawerMode === 'create'
                    ? 'Agregar estudiante'
                    : drawerMode === 'transfer'
                      ? 'Cambiar de sección'
                    : drawerMode === 'edit'
                      ? 'Editar estudiante'
                      : drawerMode === 'deactivate'
                        ? 'Desactivar estudiante'
                        : 'Ficha del estudiante'}
                </h2>
                <button
                  type="button"
                  onClick={closeStudentDialog}
                  disabled={saving}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-ink-muted hover:bg-wine-soft hover:text-wine"
                  aria-label="Cerrar ficha"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-6 py-6">
                {formError && (
                  <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900">
                    {formError}
                  </div>
                )}

                {drawerMode === 'view' && selected && (
                  <div className="space-y-6">
                    <div className="flex flex-col items-center text-center">
                      <div className="relative h-24 w-24 overflow-hidden rounded-full border-2 border-white bg-wine-soft shadow-md">
                        {photoUrl ? (
                          <img
                            src={photoUrl}
                            alt="Fotografía del estudiante"
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center font-serif text-2xl font-medium text-wine">
                            {(selected.givenNames[0] || '') + (selected.familyNames[0] || '')}
                          </div>
                        )}
                      </div>
                      <h3 className="mt-4 font-serif text-2xl font-medium text-ink">
                        {selected.givenNames} {selected.familyNames}
                      </h3>
                      <p className="mt-1 font-mono text-xs text-ink-muted">{selected.code}</p>
                    </div>

                    <dl className="divide-y divide-wine/8 rounded-2xl border border-wine/10 bg-white/75 px-4 text-xs">
                      <div className="flex justify-between py-3.5">
                        <dt className="text-ink-muted">Estado</dt>
                        <dd className="font-semibold text-ink">
                          {selected.active ? 'Activo' : 'Inactivo'}
                        </dd>
                      </div>
                      <div className="flex justify-between py-3.5">
                        <dt className="text-ink-muted">Documento</dt>
                        <dd className="font-mono font-semibold text-ink">
                          {selected.documentNumber
                            ? `${selected.documentType || 'DNI'} · ${selected.documentNumber}`
                            : 'No registrado'}
                        </dd>
                      </div>
                      <div className="flex justify-between py-3.5">
                        <dt className="text-ink-muted">Fotografía</dt>
                        <dd className="font-semibold text-ink">
                          {selected.photoAvailable ? 'Registrada' : 'Sin fotografía'}
                        </dd>
                      </div>
                    </dl>

                    <div className="space-y-2.5">
                      <button
                        type="button"
                        onClick={() => openEditDrawer(selected)}
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-wine px-4 py-2.5 text-xs font-semibold text-white hover:bg-wine-hover"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>Editar datos</span>
                      </button>

                      <label className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-wine/15 bg-white px-4 py-2.5 text-xs font-semibold text-ink hover:border-wine/40 hover:text-wine">
                        <Camera className="h-3.5 w-3.5" />
                        <span>
                          {saving
                            ? 'Subiendo fotografía…'
                            : selected.photoAvailable
                              ? 'Cambiar fotografía'
                              : 'Subir fotografía'}
                        </span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => void handlePhotoUpload(e)}
                          disabled={saving}
                          className="hidden"
                        />
                      </label>

                      {selected.active && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeactivateReason('');
                            setFormError(null);
                            setDrawerMode('deactivate');
                          }}
                          className="flex w-full items-center justify-center gap-1.5 py-2 text-xs font-medium text-rose-800 hover:underline"
                        >
                          <UserX className="h-3.5 w-3.5" />
                          <span>Desactivar en el sistema</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {(drawerMode === 'create' || drawerMode === 'edit') && (
                  <form
                    onSubmit={drawerMode === 'create' ? handleSubmitCreate : handleSubmitEdit}
                    className="space-y-4"
                  >
                    <fieldset disabled={saving} className="space-y-4">
                    {drawerMode === 'create' && rosterAction && (
                      <p className="text-sm text-ink-secondary">Usa esta opción después de importar el padrón del año lectivo seleccionado.</p>
                    )}
                    {drawerMode === 'create' && (
                      <label className="block text-xs font-semibold text-ink-secondary">
                        Código del estudiante
                        <input
                          required
                          value={formCode}
                          onChange={(e) => setFormCode(e.target.value)}
                          placeholder="Ej. EST-2026-061"
                          className="mt-1.5 w-full rounded-xl border border-wine/15 bg-white px-3.5 py-2.5 text-sm font-normal text-ink focus:border-wine focus:outline-none"
                        />
                      </label>
                    )}
                    <label className="block text-xs font-semibold text-ink-secondary">
                      Nombres
                      <input
                        required
                        value={formGiven}
                        onChange={(e) => setFormGiven(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-wine/15 bg-white px-3.5 py-2.5 text-sm font-normal text-ink focus:border-wine focus:outline-none"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-ink-secondary">
                      Apellidos
                      <input
                        required
                        value={formFamily}
                        onChange={(e) => setFormFamily(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-wine/15 bg-white px-3.5 py-2.5 text-sm font-normal text-ink focus:border-wine focus:outline-none"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-3">
                      <label className="block text-xs font-semibold text-ink-secondary">
                        Tipo doc.
                        <select
                          value={formDocType}
                          onChange={(e) => setFormDocType(e.target.value)}
                          className="mt-1.5 w-full rounded-xl border border-wine/15 bg-white px-3 py-2.5 text-sm font-normal text-ink focus:border-wine focus:outline-none"
                        >
                          <option value="DNI">DNI</option>
                          <option value="CE">CE</option>
                          <option value="PASSPORT">Pasaporte</option>
                        </select>
                      </label>
                      <label className="block text-xs font-semibold text-ink-secondary">
                        Número
                        <input
                          value={formDocNum}
                          onChange={(e) => setFormDocNum(e.target.value)}
                          placeholder="Opcional"
                          className="mt-1.5 w-full rounded-xl border border-wine/15 bg-white px-3.5 py-2.5 text-sm font-normal text-ink focus:border-wine focus:outline-none"
                        />
                      </label>
                    </div>
                    {drawerMode === 'create' && rosterAction && (
                      <IncorporationPlacement context={rosterAction} value={placement} onChange={setPlacement} />
                    )}
                    </fieldset>
                    <div className="flex gap-2.5 pt-4">
                      <button
                        type="button"
                        onClick={selected ? () => setDrawerMode('view') : closeStudentDialog}
                        disabled={saving}
                        className="flex-1 rounded-xl border border-wine/15 bg-white py-2.5 text-xs font-semibold text-ink"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={saving || (drawerMode === 'create' && (!placement.sectionId || !placement.date))}
                        className="flex-1 rounded-xl bg-wine py-2.5 text-xs font-semibold text-white hover:bg-wine-hover disabled:opacity-50"
                      >
                        {saving ? 'Guardando…' : drawerMode === 'create' ? 'Incorporar estudiante' : 'Guardar'}
                      </button>
                    </div>
                  </form>
                )}

                {drawerMode === 'transfer' && rosterAction && (
                  <SectionTransfer
                    context={rosterAction} schoolId={school.id} day={school.day} saving={saving} onSaving={setSaving}
                    onClose={closeStudentDialog}
                    onSuccess={message => {
                      dialog.current?.close();
                      setDrawerMode('view');
                      setNotice(message);
                      setRosterRevision(revision => revision + 1);
                    }}
                  />
                )}

                {drawerMode === 'deactivate' && selected && (
                  <form onSubmit={handleConfirmDeactivate} className="space-y-4">
                    <p className="text-xs leading-relaxed text-ink-secondary">
                      Al desactivar a <strong>{selected.givenNames} {selected.familyNames}</strong>, dejará de aparecer en nuevas listas QR pero su historial previo de asistencia permanecerá intacto.
                    </p>
                    <label className="block text-xs font-semibold text-ink-secondary">
                      Motivo de desactivación
                      <textarea
                        required
                        minLength={5}
                        rows={3}
                        value={deactivateReason}
                        onChange={(e) => setDeactivateReason(e.target.value)}
                        placeholder="Indica el motivo institucional…"
                        className="mt-1.5 w-full rounded-xl border border-wine/15 bg-white p-3 text-sm font-normal text-ink focus:border-wine focus:outline-none"
                      />
                    </label>
                    <div className="flex gap-2.5 pt-2">
                      <button
                        type="button"
                        onClick={() => setDrawerMode('view')}
                        className="flex-1 rounded-xl border border-wine/15 bg-white py-2.5 text-xs font-semibold text-ink"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={saving}
                        className="flex-1 rounded-xl bg-rose-700 py-2.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                      >
                        {saving ? 'Procesando…' : 'Confirmar baja'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
