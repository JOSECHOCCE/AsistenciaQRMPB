'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Settings2 } from 'lucide-react';
import { newIdempotencyKey } from '@/ui/lib/idempotency-key';

interface SettingsWrite {
  key: string;
  version: number;
}

interface SettingsDialogProps {
  title: string;
  description: string;
  label: string;
  hint: string;
  enabled: boolean;
  version: number;
  triggerClassName: string;
  triggerLabel?: string;
  disabled?: boolean;
  confirmation: (enabled: boolean) => string;
  onSave: (enabled: boolean, write: SettingsWrite) => Promise<boolean>;
}

const action = 'inline-flex min-h-11 items-center justify-center rounded-[10px] px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine motion-reduce:transition-none';
const primaryAction = `${action} border border-wine bg-wine text-white hover:bg-wine-hover disabled:opacity-55`;

export function SettingsDialog({
  title, description, label, hint, enabled, version, triggerClassName, triggerLabel = 'Ajustes', disabled, confirmation, onSave,
}: SettingsDialogProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const retry = useRef<(SettingsWrite & { enabled: boolean }) | null>(null);
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(enabled);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<boolean | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [open]);

  useEffect(() => {
    if (open && saved !== null) confirmationHeading.current?.focus();
  }, [open, saved]);

  function openSettings() {
    setDraft(enabled);
    setSaved(null);
    setError('');
    setOpen(true);
  }

  const hasChange = draft !== enabled || retry.current?.enabled === draft;

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || inFlight.current || !hasChange) return;

    const write = retry.current?.enabled === draft
      ? retry.current
      : { enabled: draft, version, key: newIdempotencyKey() };
    retry.current = write;
    inFlight.current = true;
    setSaving(true);
    setError('');

    try {
      const committedValue = await onSave(draft, write);
      if (typeof committedValue !== 'boolean') throw new Error('El servidor no confirmó el guardado. Inténtalo de nuevo.');
      retry.current = null;
      setSaved(committedValue);
    } catch (cause) {
      const failure = cause as { status?: number; retryable?: boolean } | undefined;
      if (failure?.status && failure.status < 500 && failure.status !== 408 && failure.status !== 429 && !failure.retryable) {
        retry.current = null;
      }
      setError(cause instanceof Error ? cause.message : 'No se pudieron guardar los cambios. Inténtalo de nuevo.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <button type="button" onClick={openSettings} disabled={disabled} aria-label={title}
        aria-haspopup="dialog" aria-controls={id} className={triggerClassName}>
        <Settings2 size={18} strokeWidth={1.8} className="shrink-0 text-wine" aria-hidden="true" />
        {triggerLabel}
      </button>

      <dialog ref={dialog} id={id} aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}
        onClose={() => setOpen(false)}
        onCancel={(event) => { if (inFlight.current) event.preventDefault(); }}
        onKeyDown={(event) => event.stopPropagation()}
        className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-[29rem] overflow-y-auto overscroll-contain rounded-[19px] border border-hairline bg-surface p-6 font-sans text-ink shadow-[0_14px_34px_-7px_rgba(70,20,38,0.21)] backdrop:bg-[#2c2020]/36 backdrop:backdrop-blur-[2px]">
        {saved === null ? (
          <form onSubmit={saveSettings}>
            <h2 id={`${id}-title`} className="font-serif text-[1.625rem] leading-tight font-semibold tracking-[-0.02em]">{title}</h2>
            <p id={`${id}-description`} className="mt-1.5 text-sm leading-5 text-ink-secondary">{description}</p>

            <div className="mt-5 flex min-h-[5.5rem] items-center justify-between gap-4 border-y border-hairline py-3">
              <div className="min-w-0">
                <p id={`${id}-label`} className="text-base leading-snug font-semibold">{label}</p>
                <p id={`${id}-hint`} className="mt-1 text-sm leading-5 text-ink-secondary">{hint}</p>
              </div>
              <button type="button" role="switch" aria-checked={draft} aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`}
                disabled={saving} onClick={() => { setDraft(!draft); setError(''); }}
                className="group grid h-11 w-[58px] shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine disabled:opacity-60">
                <span aria-hidden="true" className={`relative block h-7 w-12 rounded-full transition-colors motion-reduce:transition-none ${draft ? 'bg-wine group-hover:bg-wine-hover' : 'bg-ink-muted group-hover:bg-ink-secondary'}`}>
                  <span className={`absolute start-[3px] top-[3px] size-[22px] rounded-full bg-white shadow-sm transition-transform duration-150 motion-reduce:transition-none ${draft ? 'translate-x-5' : ''}`} />
                </span>
              </button>
            </div>

            {error && <p role="alert" className="mt-3 rounded-lg border border-[#eccda1] bg-[#fdf3e3] px-3 py-2 text-sm leading-5 text-[#784a0f]">{error}</p>}

            <div className="mt-4 flex flex-wrap justify-end gap-2.5">
              <button type="button" onClick={() => dialog.current?.close()} disabled={saving}
                className={`${action} min-w-24 border border-hairline bg-surface text-ink hover:bg-tint disabled:opacity-55`}>
                Cancelar
              </button>
              <button type="submit" disabled={!hasChange || disabled} aria-disabled={saving || undefined} className={`${primaryAction} min-w-[9.4375rem] aria-disabled:opacity-70`}>
                {saving ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="min-h-[10.5rem] border-b border-hairline pt-0.5 pb-5 text-center">
              <span className="mx-auto grid size-[58px] place-items-center rounded-full border border-[#c1dec8] bg-[#ebf5ee] text-[#1f5432]" aria-hidden="true">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <motion.path d="m5 12 4 4L19 6" initial={reduceMotion ? false : { pathLength: 0 }} animate={{ pathLength: 1 }}
                    transition={{ duration: reduceMotion ? 0 : 0.28, ease: [0.16, 1, 0.3, 1] }} />
                </svg>
              </span>
              <h2 ref={confirmationHeading} id={`${id}-title`} tabIndex={-1}
                className="mt-4 font-serif text-[1.625rem] leading-tight font-semibold tracking-[-0.02em] outline-none">Cambios guardados</h2>
              <p id={`${id}-description`} className="mt-2 text-sm leading-5 text-ink-secondary">{confirmation(saved)}</p>
            </div>
            <div className="mt-4 flex justify-end">
              <button type="button" onClick={() => dialog.current?.close()} className={`${primaryAction} min-w-25`}>Listo</button>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
