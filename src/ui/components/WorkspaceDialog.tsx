import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

const buttonBase = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-[9px] px-3.5 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine disabled:opacity-50 motion-reduce:transition-none';
export const workspaceButton = buttonBase + ' border border-hairline bg-surface text-ink enabled:hover:bg-tint';
export const workspacePrimary = buttonBase + ' bg-wine text-white enabled:hover:bg-wine-hover';
export const workspaceQuiet = buttonBase + ' text-wine enabled:hover:bg-wine-soft';
export const workspaceSurface = 'overflow-hidden rounded-[14px] border border-hairline bg-surface';

export function WorkspaceDialog({ title, subtitle, identity, lead, children, actions, busy = false, locked = false, compact = false, onClose }: {
  title: string; subtitle?: string; identity?: ReactNode; lead?: ReactNode; children?: ReactNode; actions?: ReactNode;
  busy?: boolean; locked?: boolean; compact?: boolean; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  useEffect(() => {
    heading.current?.focus();
  }, [title]);

  return (
    <dialog ref={ref} aria-labelledby={id} aria-busy={busy}
      onCancel={event => { event.preventDefault(); if (!locked) onClose(); }}
      onClick={compact ? event => { if (!locked && event.target === event.currentTarget) onClose(); } : undefined}
      onKeyDown={event => event.stopPropagation()}
      className={'fixed inset-0 m-auto h-fit max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] overflow-hidden rounded-[18px] border-0 bg-surface p-0 text-ink shadow-[0_18px_52px_rgba(33,20,20,0.24)] backdrop:bg-[#281a18]/37 backdrop:backdrop-blur-[5px] ' + (compact ? 'max-w-[472px]' : lead ? 'max-w-[30rem]' : 'max-w-[46rem]')}>
      <div className="flex max-h-[calc(100dvh_-_2rem)] flex-col">
        <header className={'shrink-0 border-b border-hairline px-5 py-5 sm:px-6 ' + (lead ? 'grid justify-items-center gap-3 text-center' : 'flex items-start justify-between gap-4')}>
          {lead}
          <div className={identity ? 'flex min-w-0 items-center gap-3' : undefined}>
            {identity}
            <div className={identity ? 'min-w-0' : undefined}>
              <h2 id={id} ref={heading} tabIndex={-1} className="font-serif text-[28px] leading-tight tracking-tight outline-none">{title}</h2>
              {subtitle && <p className="mt-1.5 break-words text-[13px] text-ink-muted">{subtitle}</p>}
            </div>
          </div>
          {!lead && <button type="button" aria-label="Cerrar" disabled={locked} onClick={onClose}
            className={workspaceQuiet + ' size-10 shrink-0 !px-0 text-ink-muted'}><X size={19} aria-hidden="true" /></button>}
        </header>
        {children && <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">{children}</div>}
        {(!compact || actions != null) && (
          <footer className={'flex shrink-0 flex-wrap gap-2.5 border-t border-hairline bg-tint px-5 py-4 sm:px-6 ' + (lead ? 'justify-center' : 'justify-end')}>
            {actions}
          </footer>
        )}
      </div>
    </dialog>
  );
}
