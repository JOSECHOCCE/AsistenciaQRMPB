import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'I.E.P. María Parado de Bellido · Asistencia Escolar',
  description: 'Sistema institucional de control de ingreso y asistencia escolar diaria en aula.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,600;9..144,700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body
        suppressHydrationWarning
        className="min-h-screen antialiased selection:bg-wine selection:text-[#fff7f1]"
      >
        {children}
      </body>
    </html>
  );
}
