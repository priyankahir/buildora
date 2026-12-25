import type { Metadata } from 'next';
import { ComingSoon } from '@/features/workspace/coming-soon';

export const metadata: Metadata = { title: 'Coming soon' };

/** Sidebar modules that later phases build. Keeps navigation free of dead ends. */
export default async function ComingSoonPage({ params }: { params: Promise<{ rest: string[] }> }) {
  const { rest } = await params;
  return <ComingSoon section={rest[0] ?? ''} />;
}
