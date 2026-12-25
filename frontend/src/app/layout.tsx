import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import type { ReactNode } from 'react';
import { AppProviders } from '@/components/app-providers';
import { Toaster } from '@/components/ui/sonner';
import './globals.css';

// Self-hosted at build time by next/font (no runtime request to Google).
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Buildora', template: '%s · Buildora' },
  description: 'One Platform. Every Project. Complete Control.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en-IN" className={inter.variable}>
      <body className="min-h-screen">
        <AppProviders>{children}</AppProviders>
        <Toaster />
      </body>
    </html>
  );
}
