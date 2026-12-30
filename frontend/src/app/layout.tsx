import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import { headers } from 'next/headers';
import { connection } from 'next/server';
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

/**
 * Every page renders per request: the Content-Security-Policy nonce set by proxy.ts
 * is unique per request, and Next.js can only add it to scripts at request time.
 */
export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  await connection();
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    // The theme script sets class="dark" before React loads, so the server markup differs
    // on that one attribute by design.
    <html lang="en-IN" className={inter.variable} suppressHydrationWarning>
      <body className="min-h-screen">
        <AppProviders {...(nonce ? { nonce } : {})}>
          {children}
          <Toaster />
        </AppProviders>
      </body>
    </html>
  );
}
