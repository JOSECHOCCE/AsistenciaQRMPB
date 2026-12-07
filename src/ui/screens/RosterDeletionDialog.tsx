'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { useRosterWrite } from './roster-enrollment';

interface Preview {
  year: { id: string; name: string };
  counts: { enrollments: number; gateEntries: number; classResults: number };
  previewToken: string;
}

export function RosterDeletionDialog({ schoolId, yearId, onClose, onSuccess, onAccessFailure }: {
  schoolId: string;
  yearId: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const write = useRosterWrite(schoolId);

  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setPreview(null);
    const params = new URLSearchParams({ schoolId, academicYearId: yearId });
    fetch(`/api/v1/roster/deletion?${params}`, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (response.status === 401) onAccessFailure('expired');
        if (response.status === 403) onAccessFailure('forbidden');
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error?.message || 'No se pudo revisar el padrón.');
        if (!controller.signal.aborted) setPreview(data as Preview);
      })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'No se pudo revisar el padrón.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [schoolId, yearId, attempt, onAccessFailure]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || saving || confirmation !== preview.year.name || reason.trim().length < 10) return;
    setSaving(true);
    setError('');
    try {
      await write('/api/v1/roster/deletion', 'POST', {
        academicYearId: preview.year.id, yearName: confirmation, reason: reason.trim(), previewToken: preview.previewToken,
      });
      onSuccess(`Se borró el padrón de ${preview.year.name} y sus asistencias.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo borrar el padrón.');
    } finally { setSaving(false); }
  }

  return <dialog ref={dialog} aria-labelledby="roster-delete-title" aria-busy={saving}
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}
    className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-[39rem] overflow-y-auto rounded-[19px] border border-hairline bg-surface p-0 text-ink shadow-[0_10px_35px_rgba(25,25,25,0.16)] backdrop:bg-[#2c2020]/36 backdrop:backdrop-blur-[5px]">
    <form onSubmit={submit}>
      <div className="flex items-start justify-between gap-4 border-b border-wine/10 px-6 py-5">
        <div><p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">Gestión del padrón</p>
          <h2 id="roster-delete-title" className="mt-1 font-serif text-2xl text-ink">{preview ? `Borrar padrón de ${preview.year.name}` : 'Revisar borrado del padrón'}</h2>
        </div>
        <button type="button" aria-label="Cerrar" disabled={saving} onClick={onClose} className="rounded-lg p-2 text-ink-muted hover:bg-wine/5 disabled:opacity-50"><X className="h-5 w-5" /></button>
      </div>
      <div className="space-y-5 px-6 py-5">
        <div className="flex gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <div><strong>Esta acción es permanente.</strong><p className="mt-1">Se borrarán todas las matrículas y asistencias de Puerta y Aula del año seleccionado, en todos los grados y secciones.</p></div>
        </div>
        {loading && <p role="status" className="text-sm text-ink-muted">Revisando los registros del año…</p>}
        {preview && <>
          <div><h3 className="text-sm font-semibold">Registros que se eliminarán</h3>
            <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {[['Matrículas', preview.counts.enrollments], ['Registros de Puerta', preview.counts.gateEntries], ['Resultados de Aula', preview.counts.classResults]].map(([label, count]) =>
                <div key={String(label)} className="rounded-xl border border-wine/10 bg-white p-3"><dt className="text-xs text-ink-muted">{label}</dt><dd className="mt-1 text-xl font-semibold">{Number(count).toLocaleString('es-PE')}</dd></div>)}
            </dl>
          </div>
          <p className="text-sm text-ink-secondary">También se borrarán las correcciones y registros de importación relacionados. Las fichas, cuentas, auditorías, exportaciones y copias de seguridad no se borran.</p>
          <label className="block text-sm font-semibold">Motivo del borrado
            <textarea value={reason} onChange={event => setReason(event.target.value)} minLength={10} maxLength={500} required rows={2} disabled={saving}
              placeholder="Escribe el motivo" className="mt-2 w-full rounded-xl border border-wine/15 bg-white px-3 py-2.5 text-sm font-normal focus:border-wine focus:outline-none" />
          </label>
          <label className="block text-sm font-semibold">Escribe {preview.year.name} para confirmar
            <input value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off" required disabled={saving}
              className="mt-2 w-full rounded-xl border border-wine/15 bg-white px-3 py-2.5 text-sm font-normal focus:border-wine focus:outline-none" />
          </label>
        </>}
        {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}
          {!saving && <button type="button" onClick={() => { setConfirmation(''); setAttempt(value => value + 1); }} className="ml-2 font-semibold underline">Volver a revisar</button>}
        </div>}
      </div>
      <div className="flex flex-wrap justify-end gap-3 border-t border-wine/10 px-6 py-4">
        <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-wine/15 px-4 py-2.5 text-sm font-semibold disabled:opacity-50">Cancelar</button>
        <button type="submit" disabled={!preview || loading || saving || confirmation !== preview.year.name || reason.trim().length < 10}
          className="inline-flex items-center gap-2 rounded-xl bg-rose-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-900 disabled:cursor-not-allowed disabled:opacity-50">
          <Trash2 className="h-4 w-4" aria-hidden="true" />{saving ? 'Borrando…' : 'Borrar padrón y registros'}
        </button>
      </div>
    </form>
  </dialog>;
}
