import type { CSSProperties } from 'react';

export function LoadingDots() {
  return <span className="app-loading-dots" aria-hidden="true"><i /></span>;
}

export function LoadingCaption({ label, className = '' }: { label: string; className?: string }) {
  return <span className={`app-loading-caption ${className}`} role="status"><LoadingDots />{label}</span>;
}

export function LoadingState({ label, className = '' }: { label: string; className?: string }) {
  return (
    <div className={`app-loading-panel ${className}`}>
      <LoadingCaption label={label} />
      <div className="app-loading-lines" aria-hidden="true">
        {['48%', '92%', '72%'].map(width => (
          <span key={width} className="app-loading-line" style={{ '--loading-width': width } as CSSProperties} />
        ))}
      </div>
    </div>
  );
}
