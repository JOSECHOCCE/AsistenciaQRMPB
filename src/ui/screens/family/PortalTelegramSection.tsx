'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  BellOff,
  CheckCircle2,
  Clock,
  DoorOpen,
  ExternalLink,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { PortalProfile } from '@/server/contracts/dtos/portal';
import { workspaceButton, workspacePrimary, workspaceSurface } from '@/ui/components/WorkspaceDialog';
import { PortalRequestError } from './PortalOverview';

interface TelegramStatusDto {
  botUsername: string;
  notificationsEnabled: boolean;
  status: 'NOT_LINKED' | 'ACTIVE' | 'REVOKED' | 'BLOCKED';
  linkedAt: string | null;
  telegramUsername: string | null;
  hasPendingToken: boolean;
  pendingExpiresAt: string | null;
}

interface TelegramLinkDto {
  botUsername: string;
  deepLink: string;
  expiresAt: string;
  ttlSeconds: number;
}

function formatLinkedDate(iso: string | null): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(dt);
}

export function PortalTelegramSection({
  profile,
  refreshToken,
  onAccessFailure,
}: {
  profile: PortalProfile;
  refreshToken: number;
  onAccessFailure: (status: 'expired' | 'forbidden') => void;
}) {
  const [statusData, setStatusData] = useState<TelegramStatusDto | null>(null);
  const [pendingLink, setPendingLink] = useState<TelegramLinkDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const schoolId = profile.school.id;

  const loadStatus = useCallback(
    async (signal?: AbortSignal) => {
      const query = new URLSearchParams({ schoolId });
      const response = await fetch('/api/v1/portal/telegram?' + query, {
        signal,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!response.ok) throw new PortalRequestError(response.status);
      const data = (await response.json()) as TelegramStatusDto;
      if (!signal?.aborted) {
        setStatusData(data);
        if (data.status === 'ACTIVE') {
          setPendingLink(null);
        }
      }
    },
    [schoolId]
  );

  useEffect(() => {
    if (!profile.school.gateEnabled || profile.students.length === 0) return;
    const controller = new AbortController();
    void loadStatus(controller.signal).catch((error) => {
      if (controller.signal.aborted) return;
      if (error instanceof PortalRequestError && (error.status === 401 || error.status === 403)) {
        onAccessFailure(error.status === 401 ? 'expired' : 'forbidden');
        return;
      }
      setStatusData(null);
    });
    return () => controller.abort();
  }, [profile.school.gateEnabled, profile.students.length, refreshToken, loadStatus, onAccessFailure]);

  // Refresca el estado automáticamente cuando el apoderado regresa desde la app de Telegram
  useEffect(() => {
    if (!pendingLink && !statusData?.hasPendingToken) return;
    const handleReturn = () => {
      if (document.visibilityState === 'visible') {
        void loadStatus().catch(() => {});
      }
    };
    window.addEventListener('focus', handleReturn);
    document.addEventListener('visibilitychange', handleReturn);
    return () => {
      window.removeEventListener('focus', handleReturn);
      document.removeEventListener('visibilitychange', handleReturn);
    };
  }, [pendingLink, statusData?.hasPendingToken, loadStatus]);

  if (!profile.school.gateEnabled || profile.students.length === 0) return null;
  if (!statusData || !statusData.notificationsEnabled) return null;

  async function handleIssueLink() {
    setBusy(true);
    setErrorMessage(null);
    try {
      const query = new URLSearchParams({ schoolId });
      const response = await fetch('/api/v1/portal/telegram?' + query, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (!response.ok) throw new PortalRequestError(response.status);
      const issued = (await response.json()) as TelegramLinkDto;
      setPendingLink(issued);
      setStatusData((prev) =>
        prev
          ? { ...prev, hasPendingToken: true, pendingExpiresAt: issued.expiresAt }
          : prev
      );
    } catch (error) {
      if (error instanceof PortalRequestError && (error.status === 401 || error.status === 403)) {
        onAccessFailure(error.status === 401 ? 'expired' : 'forbidden');
        return;
      }
      setErrorMessage('No pudimos generar el enlace de Telegram. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke() {
    setBusy(true);
    setErrorMessage(null);
    try {
      const query = new URLSearchParams({ schoolId });
      const response = await fetch('/api/v1/portal/telegram?' + query, {
        method: 'DELETE',
        credentials: 'same-origin',
      });
      if (!response.ok) throw new PortalRequestError(response.status);
      const updated = (await response.json()) as TelegramStatusDto;
      setPendingLink(null);
      setStatusData(updated);
    } catch (error) {
      if (error instanceof PortalRequestError && (error.status === 401 || error.status === 403)) {
        onAccessFailure(error.status === 401 ? 'expired' : 'forbidden');
        return;
      }
      setErrorMessage('No pudimos desactivar los avisos. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRefreshStatus() {
    setBusy(true);
    setErrorMessage(null);
    try {
      await loadStatus();
    } catch (error) {
      if (error instanceof PortalRequestError && (error.status === 401 || error.status === 403)) {
        onAccessFailure(error.status === 401 ? 'expired' : 'forbidden');
        return;
      }
      setErrorMessage('No pudimos verificar el estado actual en Telegram.');
    } finally {
      setBusy(false);
    }
  }

  const botHandle = `@${statusData.botUsername}`;
  const isPendingLinkReady = Boolean(pendingLink && statusData.status !== 'ACTIVE');
  const linkedDateLabel = formatLinkedDate(statusData.linkedAt);
  const sampleStudentName = profile.students[0]?.fullName || 'Estudiante vinculado';
  const showLatePreview = statusData.status === 'REVOKED' || statusData.status === 'BLOCKED';

  return (
    <section
      aria-labelledby="telegram-gate-heading"
      className={
        workspaceSurface +
        ' grid gap-6 p-5 sm:p-6 xl:grid-cols-[minmax(0,1fr)_1px_356px] xl:items-center xl:gap-7'
      }
    >
      <div className="min-w-0 space-y-3">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="grid size-10 shrink-0 place-items-center rounded-[10px] bg-wine-soft text-wine"
          >
            <Send size={18} />
          </span>
          <div className="min-w-0">
            <h2 id="telegram-gate-heading" className="font-serif text-[24px] leading-tight text-ink">
              Avisos de ingreso por Telegram
            </h2>
            <p className="mt-0.5 text-[13px] text-ink-muted">
              Notificación gratuita en tu celular cuando registren entrada en Puerta.
            </p>
          </div>
        </div>

        {statusData.status === 'ACTIVE' && (
          <>
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#c1dec8] bg-[#ebf5ee] px-3 py-1 text-xs font-semibold text-[#1f5432]">
              <CheckCircle2 size={14} className="shrink-0 text-[#2b7a4b]" aria-hidden="true" />
              Avisos activos{statusData.telegramUsername ? ` · ${statusData.telegramUsername}` : ''}
            </span>
            <p className="text-[13px] leading-relaxed text-ink-secondary">
              {linkedDateLabel ? `Activo desde el ${linkedDateLabel}. ` : ''}
              Recibes en privado los ingresos y correcciones de Puerta de tus estudiantes vinculados vigentes.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRevoke()}
                className={
                  workspaceButton +
                  ' min-h-[44px] w-full border-[#eac0c7] bg-[#fff8f9] text-[#8c1d35] enabled:hover:bg-[#fcecef] sm:w-auto'
                }
              >
                <BellOff size={16} aria-hidden="true" />
                {busy ? 'Desactivando…' : 'Desactivar avisos'}
              </button>
            </div>
          </>
        )}

        {statusData.status !== 'ACTIVE' && isPendingLinkReady && pendingLink && (
          <>
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#eccda1] bg-[#fdf3e3] px-3 py-1 text-xs font-semibold text-[#784a0f]">
              <Clock size={14} className="shrink-0 text-[#c67b1b]" aria-hidden="true" />
              Enlace listo · Expira en 15 min
            </span>
            <p className="text-[13px] leading-relaxed text-ink-secondary">
              Tu enlace personal ya está listo. Ábrelo en Telegram, presiona <strong>Iniciar</strong> en{' '}
              <strong>{botHandle}</strong> y luego verifica aquí el estado.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <a
                href={pendingLink.deepLink}
                target="_blank"
                rel="noopener noreferrer"
                className={workspacePrimary + ' min-h-[44px] w-full sm:w-auto'}
              >
                <ExternalLink size={16} aria-hidden="true" />
                Abrir en {botHandle}
              </a>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleIssueLink()}
                className={workspaceButton + ' min-h-[44px] w-full sm:w-auto'}
              >
                <RefreshCw size={15} aria-hidden="true" />
                Generar nuevo enlace
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRefreshStatus()}
                className={workspaceButton + ' min-h-[44px] w-full sm:w-auto'}
              >
                {busy ? 'Verificando…' : 'Ya presioné Iniciar'}
              </button>
            </div>
          </>
        )}

        {statusData.status !== 'ACTIVE' && !isPendingLinkReady && (
          <>
            {statusData.status === 'REVOKED' || statusData.status === 'BLOCKED' ? (
              <>
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#eac0c7] bg-[#fcecef] px-3 py-1 text-xs font-semibold text-[#8c1d35]">
                  <BellOff size={14} className="shrink-0" aria-hidden="true" />
                  {statusData.status === 'BLOCKED' ? 'Bot bloqueado en Telegram' : 'Avisos desactivados'}
                </span>
                <p className="text-[13px] leading-relaxed text-ink-secondary">
                  No recibirás mensajes en Telegram mientras el canal esté desactivado. Tu historial sigue disponible en Hoy y Calendario.
                </p>
              </>
            ) : (
              <>
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#ddd1c7] bg-[#f3ece6] px-3 py-1 text-xs font-semibold text-[#574842]">
                  <Send size={13} className="shrink-0" aria-hidden="true" />
                  Sin vincular
                </span>
                <p className="text-[13px] leading-relaxed text-ink-secondary">
                  Toca el botón para generar un enlace único válido por 15 min, abre Telegram y presiona{' '}
                  <strong>Iniciar</strong> en <strong>{botHandle}</strong>.
                </p>
              </>
            )}
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleIssueLink()}
                className={workspacePrimary + ' min-h-[44px] w-full sm:w-auto'}
              >
                <Send size={16} aria-hidden="true" />
                {busy
                  ? 'Preparando enlace…'
                  : statusData.status === 'REVOKED' || statusData.status === 'BLOCKED'
                    ? 'Volver a activar en Telegram'
                    : 'Activar avisos en Telegram'}
              </button>
            </div>
          </>
        )}

        {errorMessage && (
          <p role="alert" className="text-xs font-medium text-[#8c1d35]">
            {errorMessage}
          </p>
        )}
      </div>

      <div aria-hidden="true" className="hidden h-full w-px bg-hairline xl:block" />

      <aside
        aria-label="Ejemplo de mensaje de Puerta en Telegram"
        className="space-y-2.5 rounded-[12px] bg-canvas p-4"
      >
        <div className="flex items-center gap-2 text-xs font-semibold text-ink-muted">
          <DoorOpen size={15} className="shrink-0 text-wine" aria-hidden="true" />
          <span>
            {statusData.status === 'ACTIVE'
              ? 'Último formato enviado en Puerta'
              : 'Ejemplo de aviso en tiempo real'}
          </span>
        </div>

        <div className="space-y-1.5 rounded-[10px] bg-surface p-3.5">
          <p className="text-[13px] font-semibold text-ink">Ingreso registrado en Puerta</p>
          <p className="text-xs text-ink-muted">{profile.school.name}</p>
          <p className="tabular-nums text-xs font-medium text-ink-secondary">
            Estudiante: {sampleStudentName} · 07/12/2026 · 7:42 a. m.
          </p>
          {showLatePreview ? (
            <span className="inline-flex rounded-full bg-[#fdf3e3] px-2.5 py-0.5 text-[11px] font-semibold text-[#784a0f]">
              Estado: Tardanza
            </span>
          ) : (
            <span className="inline-flex rounded-full bg-[#ebf5ee] px-2.5 py-0.5 text-[11px] font-semibold text-[#1f5432]">
              Estado: Puntual
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
          <ShieldCheck size={13} className="shrink-0" aria-hidden="true" />
          <span>Chat privado 1 a 1 · Grupos deshabilitados</span>
        </div>
      </aside>
    </section>
  );
}
