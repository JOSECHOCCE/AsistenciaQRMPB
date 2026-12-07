'use client';

import { useEffect, useRef, useState } from 'react';
import { ScanQrCode } from 'lucide-react';
import { workspaceButton, workspaceSurface } from '@/ui/components/WorkspaceDialog';

type BarcodeDetector = { detect(video: HTMLVideoElement): Promise<Array<{ rawValue?: string }>> };

export function ClassroomScanner({ blocked, saved, onScan }: {
  blocked: boolean;
  saved: boolean;
  onScan: (token: string, source: 'CAMERA' | 'HARDWARE_SCANNER') => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const reader = useRef<HTMLInputElement>(null);
  const detector = useRef<BarcodeDetector | null>(null);
  const lastToken = useRef<string | null>(null);
  const onScanRef = useRef(onScan);
  const [camera, setCamera] = useState<'loading' | 'live' | 'unavailable'>('loading');
  const [code, setCode] = useState('');

  useEffect(() => { onScanRef.current = onScan; }, [onScan]);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    async function start() {
      try {
        const { BarcodeDetector: Detector } = window as typeof window & {
          BarcodeDetector?: new (options: { formats: string[] }) => BarcodeDetector;
        };
        if (!Detector || !navigator.mediaDevices?.getUserMedia) {
          setCamera('unavailable');
          return;
        }
        detector.current = new Detector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (stopped) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        if (video.current) video.current.srcObject = stream;
        setCamera('live');
      } catch {
        if (!stopped) setCamera('unavailable');
      }
    }
    void start();
    return () => {
      stopped = true;
      stream?.getTracks().forEach(track => track.stop());
    };
  }, []);

  useEffect(() => {
    if (camera !== 'live' || blocked) return;
    let stopped = false;
    let frameInFlight = false;
    const timer = window.setInterval(async () => {
      const element = video.current;
      if (document.visibilityState !== 'visible' || frameInFlight ||
        !element || element.readyState < 2 || !detector.current) return;
      frameInFlight = true;
      try {
        const [result] = await detector.current.detect(element);
        if (stopped) return;
        const value = result?.rawValue?.trim();
        if (!value) lastToken.current = null;
        else if (value.length >= 16 && value.length <= 256 && lastToken.current !== value) {
          lastToken.current = value;
          onScanRef.current(value, 'CAMERA');
        }
      } catch {
        // The next frame can still be read after a decoder failure.
      } finally {
        frameInFlight = false;
      }
    }, 250);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [blocked, camera]);

  useEffect(() => { if (!blocked) reader.current?.focus({ preventScroll: true }); }, [blocked]);

  return (
    <section aria-labelledby="classroom-scan-title" className={workspaceSurface + ' min-w-0 space-y-3.5 p-4'}>
      <h2 id="classroom-scan-title" className="font-serif text-[22px]">Escanear carné</h2>
      <div className="relative grid min-h-[166px] place-items-center overflow-hidden rounded-[11px] bg-wine-deep">
        <video ref={video} autoPlay muted playsInline aria-label="Vista de la cámara"
          className={'absolute inset-0 size-full object-cover ' + (camera === 'live' ? '' : 'invisible')} />
        <span className="pointer-events-none relative grid size-[87px] place-items-center rounded-xl border border-peach/65 bg-wine-deep/45 text-peach">
          <ScanQrCode size={39} aria-hidden="true" />
        </span>
      </div>
      <p className="text-sm font-semibold text-ink" role="status">
        {camera === 'loading' ? 'Preparando cámara…' : camera === 'unavailable'
          ? 'Usa el lector óptico o registra desde la lista.' : blocked
            ? 'Lectura en pausa' : saved ? 'Listo para el siguiente carné' : 'Listo para escanear'}
      </p>
      <form className="flex min-w-0 gap-2" onSubmit={event => {
        event.preventDefault();
        const token = code.trim();
        if (blocked || token.length < 16) return;
        setCode('');
        lastToken.current = token;
        onScan(token, 'HARDWARE_SCANNER');
      }}>
        <input ref={reader} type="password" autoComplete="off" aria-label="Código del lector óptico" maxLength={256}
          value={code} onChange={event => setCode(event.target.value)} readOnly={blocked}
          placeholder="Lector óptico" className="min-h-10 min-w-0 flex-1 rounded-lg border border-hairline px-3 text-sm focus-visible:outline-2 focus-visible:outline-wine" />
        <button type="submit" disabled={blocked || code.trim().length < 16} className={workspaceButton}>Leer</button>
      </form>
    </section>
  );
}
