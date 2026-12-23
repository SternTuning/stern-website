import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

// Page titles, canonicals and Open Graph text come from each page's own metadata.
export const metadata: Metadata = {
  metadataBase: new URL('https://www.sterntuning.com'),
  title: {
    default: 'STERN — Engineered for those who know the difference.',
    template: '%s — STERN',
  },
  description:
    'Premium Mercedes-AMG tuning platform. ECU flash, CPC tuning, live datalogging, map switching.',
  openGraph: {
    type: 'website',
    siteName: 'STERN',
    url: './',
  },
  twitter: { card: 'summary_large_image' },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen bg-stern-black font-sans text-stern-offwhite antialiased">
        {children}
      </body>
    </html>
  );
}
